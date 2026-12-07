import { json, route, HttpError } from "@/lib/server/http";
import { getSessionUser } from "@/lib/server/session";
import { sql } from "@/lib/server/db";
import { traderStats } from "@/lib/server/stats";
import type { Profile } from "@/lib/types";

type Ctx = { params: Promise<{ username: string }> };

export const GET = route(async (_req: Request, ctx: Ctx) => {
  const { username } = await ctx.params;
  const viewer = await getSessionUser();
  const rows = await sql<Omit<Profile, "stats">[]>`
    select u.id, u.username, u.display_name, u.avatar_url, u.bio, u.x_handle, u.is_verified, u.wallet_address, u.created_at,
      (select count(*)::int from follows where following_id = u.id) as followers,
      (select count(*)::int from follows where follower_id = u.id) as following,
      (select count(*)::int from posts where user_id = u.id and status = 'active') as callouts,
      ${viewer ? sql`exists(select 1 from follows where follower_id = ${viewer.id} and following_id = u.id)` : sql`false`} as viewer_follows
    from users u where lower(u.username) = lower(${decodeURIComponent(username)}) and not u.is_suspended`;
  const p = rows[0];
  if (!p) throw new HttpError(404, "Trader not found.");
  return json({ profile: { ...p, stats: await traderStats(p.id) } });
});
