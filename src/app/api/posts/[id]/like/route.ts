import { json, route, requireUser, HttpError, uuidParam } from "@/lib/server/http";
import { sql } from "@/lib/server/db";
import { notify } from "@/lib/server/posts";
import { rateLimit } from "@/lib/server/ratelimit";

type Ctx = { params: Promise<{ id: string }> };

async function target(id: string) {
  const rows = await sql<{ user_id: string }[]>`select user_id from posts where id = ${id} and status = 'active'`;
  if (!rows[0]) throw new HttpError(404, "Callout not found.");
  return rows[0];
}

export const POST = route(async (_req: Request, ctx: Ctx) => {
  const id = uuidParam((await ctx.params).id);
  const user = await requireUser();
  rateLimit(`like:${user.id}`, 60, 60_000);
  const post = await target(id);
  const inserted = await sql`insert into likes (user_id, post_id) values (${user.id}, ${id}) on conflict do nothing returning post_id`;
  if (inserted.length) await notify(post.user_id, user.id, "like", id);
  const [{ like_count }] = await sql<{ like_count: number }[]>`select like_count from posts where id = ${id}`;
  return json({ liked: true, like_count });
});

export const DELETE = route(async (_req: Request, ctx: Ctx) => {
  const id = uuidParam((await ctx.params).id);
  const user = await requireUser();
  await sql`delete from likes where user_id = ${user.id} and post_id = ${id}`;
  const rows = await sql<{ like_count: number }[]>`select like_count from posts where id = ${id}`;
  return json({ liked: false, like_count: rows[0]?.like_count ?? 0 });
});
