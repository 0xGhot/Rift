import { z } from "zod";
import { json, route, requireUser, parseBody, HttpError, uuidParam } from "@/lib/server/http";
import { sql } from "@/lib/server/db";
import { notify } from "@/lib/server/posts";
import { rateLimit } from "@/lib/server/ratelimit";
import type { CommentNode } from "@/lib/types";

type Ctx = { params: Promise<{ id: string }> };

export const GET = route(async (_req: Request, ctx: Ctx) => {
  const id = uuidParam((await ctx.params).id);
  const comments = await sql<CommentNode[]>`
    select c.id, c.content, c.created_at, c.parent_comment_id,
      json_build_object('id', u.id, 'username', u.username, 'display_name', u.display_name, 'avatar_url', u.avatar_url,
        'is_verified', u.is_verified, 'x_handle', u.x_handle, 'wallet_address', u.wallet_address) as author
    from comments c join users u on u.id = c.user_id
    where c.post_id = ${id} and c.status = 'active' and not u.is_suspended
    order by c.created_at asc limit 500`;
  return json({ comments });
});

const Body = z.object({ content: z.string().trim().min(1).max(1000), parent_comment_id: z.string().uuid().optional() });

export const POST = route(async (req: Request, ctx: Ctx) => {
  const id = uuidParam((await ctx.params).id);
  const user = await requireUser();
  rateLimit(`comment:${user.id}`, 20, 60_000);
  const body = await parseBody(req, Body);
  const posts = await sql<{ user_id: string }[]>`select user_id from posts where id = ${id} and status = 'active'`;
  if (!posts[0]) throw new HttpError(404, "Callout not found.");
  let parentAuthor: string | null = null;
  if (body.parent_comment_id) {
    const parents = await sql<{ user_id: string }[]>`
      select user_id from comments where id = ${body.parent_comment_id} and post_id = ${id} and status = 'active'`;
    if (!parents[0]) throw new HttpError(404, "The comment you're replying to is gone.");
    parentAuthor = parents[0].user_id;
  }
  const [c] = await sql<{ id: string }[]>`
    insert into comments (user_id, post_id, parent_comment_id, content)
    values (${user.id}, ${id}, ${body.parent_comment_id ?? null}, ${body.content}) returning id`;
  await notify(posts[0].user_id, user.id, "comment", id);
  if (parentAuthor && parentAuthor !== posts[0].user_id) await notify(parentAuthor, user.id, "reply", id);
  return json({ id: c.id }, 201);
});
