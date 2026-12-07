import { z } from "zod";
import { json, route, requireAdmin, parseBody, HttpError } from "@/lib/server/http";
import { sql } from "@/lib/server/db";

export const GET = route(async (req: Request) => {
  await requireAdmin();
  const q = new URL(req.url).searchParams.get("q") || "";
  const users = await sql`
    select id, username, wallet_address, is_admin, is_suspended, is_verified, created_at,
      (select count(*)::int from posts where user_id = users.id) as posts,
      (select count(*)::int from trades where user_id = users.id) as trades
    from users ${q ? sql`where username ilike ${"%" + q + "%"} or wallet_address = ${q}` : sql``}
    order by created_at desc limit 100`;
  return json({ users });
});

const Body = z.object({ userId: z.string().uuid(), action: z.enum(["suspend", "unsuspend", "verify", "unverify"]) });

export const POST = route(async (req: Request) => {
  const admin = await requireAdmin();
  const b = await parseBody(req, Body);
  if (b.userId === admin.id && b.action === "suspend") throw new HttpError(400, "You can't suspend yourself.");
  await sql.begin(async (tx) => {
    if (b.action === "suspend" || b.action === "unsuspend") {
      await tx`update users set is_suspended = ${b.action === "suspend"}, updated_at = now() where id = ${b.userId}`;
    } else {
      await tx`update users set is_verified = ${b.action === "verify"}, updated_at = now() where id = ${b.userId}`;
    }
    await tx`insert into admin_audit_log (admin_id, action, target_type, target_id) values (${admin.id}, ${b.action}, 'user', ${b.userId})`;
  });
  return json({ ok: true });
});
