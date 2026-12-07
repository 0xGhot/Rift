import { createHash } from "node:crypto";
import { json, route, uuidParam } from "@/lib/server/http";
import { getSessionUser } from "@/lib/server/session";
import { sql } from "@/lib/server/db";

type Ctx = { params: Promise<{ id: string }> };

// Counts one view per signed-in user (or per IP+UA for visitors) per post.
export const POST = route(async (req: Request, ctx: Ctx) => {
  const id = uuidParam((await ctx.params).id);
  if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ ok: false });
  const user = await getSessionUser();
  const key = user
    ? `u:${user.id}`
    : `a:${createHash("sha256").update(`${req.headers.get("x-forwarded-for") || ""}|${req.headers.get("user-agent") || ""}`).digest("hex").slice(0, 32)}`;
  await sql`insert into post_views (post_id, viewer_key) select ${id}, ${key} where exists (select 1 from posts where id = ${id}) on conflict do nothing`;
  return json({ ok: true });
});
