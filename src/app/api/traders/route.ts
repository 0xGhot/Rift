import { json, route } from "@/lib/server/http";
import { sql } from "@/lib/server/db";
import { getSessionUser } from "@/lib/server/session";

/** Discoverable trader profiles with verified-performance summary. */
export const GET = route(async (req: Request) => {
  const p = new URL(req.url).searchParams;
  const q = (p.get("q") || "").trim().slice(0, 40);
  const sort = p.get("sort") === "followers" ? "followers" : p.get("sort") === "callouts" ? "callouts" : "pnl";
  const viewer = await getSessionUser();
  const like = `%${q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
  const traders = await sql`
    select u.id, u.username, u.display_name, u.avatar_url, u.is_verified, u.bio,
      (select count(*)::int from follows where following_id = u.id) as followers,
      (select count(*)::int from posts where user_id = u.id and status = 'active') as callouts,
      coalesce((select sum(realized_pnl)::float8 from trades where user_id = u.id and status <> 'open'), 0) as realized_pnl,
      (select count(*)::int from trades where user_id = u.id) as verified_trades,
      ${viewer ? sql`exists(select 1 from follows where follower_id = ${viewer.id} and following_id = u.id)` : sql`false`} as viewer_follows
    from users u
    where not u.is_suspended ${q ? sql`and (u.username ilike ${like} or u.display_name ilike ${like})` : sql``}
      ${viewer ? sql`and u.id <> ${viewer.id}` : sql``}
    order by ${sort === "followers" ? sql`followers desc` : sort === "callouts" ? sql`callouts desc` : sql`realized_pnl desc, followers desc`}
    limit 60`;
  return json({ traders });
});
