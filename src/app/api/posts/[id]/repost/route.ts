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
  rateLimit(`repost:${user.id}`, 60, 60_000);
  const post = await target(id);
  const inserted = await sql`insert into reposts (user_id, post_id) values (${user.id}, ${id}) on conflict do nothing returning post_id`;
  if (inserted.length) await notify(post.user_id, user.id, "repost", id);
  const [{ repost_count }] = await sql<{ repost_count: number }[]>`select repost_count from posts where id = ${id}`;
  return json({ reposted: true, repost_count });
});

export const DELETE = route(async (_req: Request, ctx: Ctx) => {
  const id = uuidParam((await ctx.params).id);
  const user = await requireUser();
  await sql`delete from reposts where user_id = ${user.id} and post_id = ${id}`;
  const rows = await sql<{ repost_count: number }[]>`select repost_count from posts where id = ${id}`;
  return json({ reposted: false, repost_count: rows[0]?.repost_count ?? 0 });
});
