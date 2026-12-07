import { json, route } from "@/lib/server/http";
import { sql } from "@/lib/server/db";
import { listPerpMarkets } from "@/lib/phoenix/server";
import { searchEvents, worldConfigured } from "@/lib/world/server";
import { queryFeed } from "@/lib/server/posts";
import { getSessionUser } from "@/lib/server/session";

export const GET = route(async (req: Request) => {
  const q = (new URL(req.url).searchParams.get("q") || "").trim().slice(0, 60);
  if (q.length < 1) return json({ markets: [], traders: [], predictions: [], posts: [] });
  const viewer = await getSessionUser();
  const like = `%${q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
  const [markets, traders, predictions, postIds] = await Promise.all([
    listPerpMarkets()
      .then((ms) => ms.filter((m) => m.symbol.toLowerCase().includes(q.toLowerCase()) || m.name.toLowerCase().includes(q.toLowerCase())).slice(0, 8))
      .catch(() => []),
    sql`select id, username, display_name, avatar_url, is_verified,
          (select count(*)::int from follows where following_id = users.id) as followers
        from users where not is_suspended and (username ilike ${like} or display_name ilike ${like})
        order by followers desc limit 8`,
    worldConfigured() ? searchEvents(q).catch(() => []) : Promise.resolve([]),
    sql<{ id: string }[]>`select id from posts where status = 'active' and content ilike ${like} order by created_at desc limit 10`,
  ]);
  const posts = postIds.length
    ? (await queryFeed({ tab: "callouts", viewerId: viewer?.id ?? null, filters: {}, postIds: postIds.map((p) => p.id) })).posts
    : [];
  return json({ markets, traders, predictions, posts });
});
