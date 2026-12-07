import { json, route, requireUser, HttpError, uuidParam } from "@/lib/server/http";
import { getSessionUser } from "@/lib/server/session";
import { queryFeed } from "@/lib/server/posts";
import { sql } from "@/lib/server/db";

type Ctx = { params: Promise<{ id: string }> };

export const GET = route(async (_req: Request, ctx: Ctx) => {
  const id = uuidParam((await ctx.params).id);
  const viewer = await getSessionUser();
  const { posts } = await queryFeed({ tab: "callouts", viewerId: viewer?.id ?? null, filters: {}, postIds: [id] });
  if (!posts[0]) throw new HttpError(404, "Callout not found.");
  return json({ post: posts[0] });
});

export const DELETE = route(async (_req: Request, ctx: Ctx) => {
  const id = uuidParam((await ctx.params).id);
  const user = await requireUser();
  const rows = await sql`update posts set status = 'removed', updated_at = now() where id = ${id} and user_id = ${user.id} returning id`;
  if (!rows.length) throw new HttpError(404, "Callout not found.");
  return json({ ok: true });
});
