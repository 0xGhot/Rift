import { z } from "zod";
import { json, route, parseBody, requireUser, HttpError } from "@/lib/server/http";
import { getSessionUser } from "@/lib/server/session";
import { queryFeed } from "@/lib/server/posts";
import { sql } from "@/lib/server/db";
import { rateLimit } from "@/lib/server/ratelimit";
import { getPerpMarket } from "@/lib/phoenix/server";
import { getMarket as getPredictionMarket, worldConfigured } from "@/lib/world/server";

export const GET = route(async (req: Request) => {
  const url = new URL(req.url);
  const p = url.searchParams;
  const viewer = await getSessionUser();
  const tab = (["callouts", "following", "best"].includes(p.get("tab") || "") ? p.get("tab") : "callouts") as "callouts" | "following" | "best";
  const pick = <T extends string>(v: string | null, allowed: readonly T[]): T | null => (v && (allowed as readonly string[]).includes(v) ? (v as T) : null);
  let authorId: string | null = null;
  if (p.get("author")) {
    const rows = await sql<{ id: string }[]>`select id from users where lower(username) = lower(${p.get("author")!})`;
    if (!rows[0]) return json({ posts: [], nextCursor: null });
    authorId = rows[0].id;
  }
  const result = await queryFeed({
    tab,
    viewerId: viewer?.id ?? null,
    filters: {
      market: pick(p.get("market"), ["perp", "prediction"] as const),
      dir: pick(p.get("dir"), ["long", "short"] as const),
      state: pick(p.get("state"), ["open", "closed"] as const),
      followingOnly: p.get("following") === "1",
    },
    cursor: p.get("cursor"),
    authorId,
    marketType: pick(p.get("marketType"), ["perp", "prediction"] as const),
    marketId: p.get("marketId"),
    sort: pick(p.get("sort"), ["new", "liked", "viewed", "performance", "foryou"] as const) ?? undefined,
  });
  return json(result);
});

const Num = z.number().finite().positive();
const Body = z.object({
  content: z.string().trim().min(1).max(2000),
  kind: z.enum(["opinion", "trade_idea", "position", "prediction"]),
  market_symbol: z.string().max(20).optional(),
  thesis: z
    .object({
      direction: z.enum(["long", "short"]),
      entry_price: Num.optional(),
      entry_price_high: Num.optional(),
      target_price: Num.optional(),
      stop_loss: Num.optional(),
      leverage: z.number().min(1).max(200).optional(),
    })
    .optional(),
  trade_id: z.string().uuid().optional(),
  prediction: z
    .object({
      ticker: z.string().max(120),
      outcome: z.enum(["yes", "no"]),
      participation_id: z.string().uuid().optional(),
    })
    .optional(),
  media_url: z.string().url().max(500).optional(),
});

export const POST = route(async (req: Request) => {
  const user = await requireUser();
  rateLimit(`post:${user.id}`, 10, 60_000);
  const body = await parseBody(req, Body);
  if (body.media_url && !/^https:\/\//.test(body.media_url)) throw new HttpError(400, "Media links must use https.");

  let marketType: "perp" | "prediction" | null = null;
  let marketId: string | null = null;
  let postType: "opinion" | "position" | "trade_idea" | "prediction" = body.kind;
  let thesisRow: Record<string, unknown> | null = null;
  let tradeId: string | null = null;
  let predictionRow: Record<string, unknown> | null = null;

  if (body.kind === "opinion" && body.market_symbol) {
    const m = await getPerpMarket(body.market_symbol);
    marketType = "perp";
    marketId = m.symbol;
  }

  if (body.kind === "trade_idea") {
    if (!body.market_symbol || !body.thesis) throw new HttpError(400, "A trade idea needs a market and a direction.");
    const m = await getPerpMarket(body.market_symbol);
    const t = body.thesis;
    const ref = m.markPrice;
    if (t.entry_price_high != null && (t.entry_price == null || t.entry_price_high < t.entry_price)) {
      throw new HttpError(400, "Entry range must be low → high.");
    }
    const anchor = t.entry_price ?? ref;
    if (anchor != null && t.target_price != null) {
      const ok = t.direction === "long" ? t.target_price > anchor : t.target_price < anchor;
      if (!ok) throw new HttpError(400, "Target must be above entry for longs and below entry for shorts.");
    }
    if (anchor != null && t.stop_loss != null) {
      const ok = t.direction === "long" ? t.stop_loss < anchor : t.stop_loss > anchor;
      if (!ok) throw new HttpError(400, "Stop-loss must be below entry for longs and above entry for shorts.");
    }
    if (t.leverage != null && t.leverage > m.maxLeverage) throw new HttpError(400, `Max leverage on ${m.symbol} is ${m.maxLeverage}x.`);
    marketType = "perp";
    marketId = m.symbol;
    thesisRow = { market_symbol: m.symbol, ...t, reference_price: ref };
  }

  if (body.kind === "position") {
    if (!body.trade_id) throw new HttpError(400, "Pick one of your verified positions to attach.");
    const rows = await sql<{ id: string; market_id: string; post_id: string | null; user_id: string }[]>`
      select id, market_id, post_id, user_id from trades where id = ${body.trade_id}`;
    const tr = rows[0];
    if (!tr || tr.user_id !== user.id) throw new HttpError(404, "Position not found.");
    if (tr.post_id) throw new HttpError(409, "That position is already attached to a callout.");
    marketType = "perp";
    marketId = tr.market_id;
    tradeId = tr.id;
  }

  if (body.kind === "prediction") {
    if (!body.prediction) throw new HttpError(400, "Pick a prediction market.");
    if (!worldConfigured()) throw new HttpError(503, "Prediction markets are not connected yet.", "provider_not_configured");
    const m = await getPredictionMarket(body.prediction.ticker);
    marketType = "prediction";
    marketId = m.ticker;
    if (body.prediction.participation_id) {
      const rows = await sql<{ id: string; user_id: string; post_id: string | null; provider_market_id: string }[]>`
        select id, user_id, post_id, provider_market_id from predictions where id = ${body.prediction.participation_id}`;
      const pr = rows[0];
      if (!pr || pr.user_id !== user.id || pr.provider_market_id !== m.ticker) throw new HttpError(404, "Participation not found.");
      if (pr.post_id) throw new HttpError(409, "That participation is already attached to a callout.");
      predictionRow = { attach: pr.id };
    } else {
      predictionRow = {
        provider_market_id: m.ticker,
        market_title: m.title,
        selected_outcome: body.prediction.outcome,
        status: "opinion",
      };
    }
  }
  if (body.kind === "opinion") postType = "opinion";

  const postId = await sql.begin(async (tx) => {
    const [post] = await tx<{ id: string }[]>`
      insert into posts (user_id, content, post_type, market_type, market_id, media_url)
      values (${user.id}, ${body.content}, ${postType}, ${marketType}, ${marketId}, ${body.media_url ?? null})
      returning id`;
    if (thesisRow) {
      const t = thesisRow as {
        market_symbol: string; direction: string; entry_price?: number; entry_price_high?: number;
        target_price?: number; stop_loss?: number; leverage?: number; reference_price: number | null;
      };
      await tx`
        insert into theses (post_id, market_symbol, direction, entry_price, entry_price_high, target_price, stop_loss, leverage, reference_price)
        values (${post.id}, ${t.market_symbol}, ${t.direction}, ${t.entry_price ?? null}, ${t.entry_price_high ?? null},
                ${t.target_price ?? null}, ${t.stop_loss ?? null}, ${t.leverage ?? null}, ${t.reference_price})`;
    }
    if (tradeId) {
      const updated = await tx`update trades set post_id = ${post.id} where id = ${tradeId} and post_id is null returning id`;
      if (!updated.length) throw new HttpError(409, "That position is already attached to a callout.");
    }
    if (predictionRow) {
      if ("attach" in predictionRow) {
        await tx`update predictions set post_id = ${post.id} where id = ${predictionRow.attach as string} and post_id is null`;
      } else {
        const pr = predictionRow as { provider_market_id: string; market_title: string; selected_outcome: string; status: string };
        await tx`
          insert into predictions (post_id, user_id, provider, provider_market_id, market_title, selected_outcome, status)
          values (${post.id}, ${user.id}, 'world', ${pr.provider_market_id}, ${pr.market_title}, ${pr.selected_outcome}, 'opinion')`;
      }
    }
    await tx`
      insert into notifications (user_id, actor_id, type, reference_id)
      select follower_id, ${user.id}, 'new_callout', ${post.id} from follows where following_id = ${user.id}`;
    return post.id;
  });

  return json({ id: postId }, 201);
});
