import { json, route } from "@/lib/server/http";
import { getMarket, getEvent, worldConfigured } from "@/lib/world/server";
import { sql } from "@/lib/server/db";
import { syncPredictionStatuses } from "@/lib/server/predictions";

type Ctx = { params: Promise<{ ticker: string }> };

export const GET = route(async (_req: Request, ctx: Ctx) => {
  if (!worldConfigured()) return json({ configured: false });
  const { ticker } = await ctx.params;
  const market = await getMarket(decodeURIComponent(ticker));
  const event = await getEvent(market.eventTicker).catch(() => null);
  await syncPredictionStatuses([market.ticker]);
  const [split] = await sql<{ yes: number; no: number; callouts: number }[]>`
    select count(*) filter (where selected_outcome = 'yes')::int as yes,
           count(*) filter (where selected_outcome = 'no')::int as no,
           (select count(*)::int from posts where market_type = 'prediction' and market_id = ${market.ticker} and status = 'active') as callouts
    from predictions where provider_market_id = ${market.ticker}`;
  return json({ configured: true, market, event, rift: split });
});
