import { json, route, requireUser, HttpError } from "@/lib/server/http";
import { sql } from "@/lib/server/db";
import { notify } from "@/lib/server/posts";
import { rateLimit } from "@/lib/server/ratelimit";

type Ctx = { params: Promise<{ username: string }> };

async function targetId(username: string) {
  const rows = await sql<{ id: string }[]>`select id from users where lower(username) = lower(${username}) and not is_suspended`;
  if (!rows[0]) throw new HttpError(404, "Trader not found.");
  return rows[0].id;
}

export const POST = route(async (_req: Request, ctx: Ctx) => {
  const { username } = await ctx.params;
  const user = await requireUser();
  rateLimit(`follow:${user.id}`, 60, 60_000);
  const id = await targetId(decodeURIComponent(username));
  if (id === user.id) throw new HttpError(400, "You can't follow yourself.");
  const ins = await sql`insert into follows (follower_id, following_id) values (${user.id}, ${id}) on conflict do nothing returning following_id`;
  if (ins.length) await notify(id, user.id, "follow", user.id);
  return json({ following: true });
});

export const DELETE = route(async (_req: Request, ctx: Ctx) => {
  const { username } = await ctx.params;
  const user = await requireUser();
  const id = await targetId(decodeURIComponent(username));
  await sql`delete from follows where follower_id = ${user.id} and following_id = ${id}`;
  return json({ following: false });
});
