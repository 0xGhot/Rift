import { z } from "zod";
import { json, route, requireAdmin, parseBody, HttpError } from "@/lib/server/http";
import { sql } from "@/lib/server/db";

export const GET = route(async () => {
  await requireAdmin();
  const reports = await sql`
    select r.id, r.reason, r.status, r.created_at, r.post_id, p.content, p.status as post_status,
      au.username as author, ru.username as reporter
    from reports r left join posts p on p.id = r.post_id left join users au on au.id = p.user_id
    join users ru on ru.id = r.reporter_id
    order by (r.status = 'open') desc, r.created_at desc limit 100`;
  return json({ reports });
});

const Body = z.object({ reportId: z.string().uuid(), action: z.enum(["hide", "remove", "restore", "dismiss"]) });

export const POST = route(async (req: Request) => {
  const admin = await requireAdmin();
  const b = await parseBody(req, Body);
  const rows = await sql<{ post_id: string | null }[]>`select post_id from reports where id = ${b.reportId}`;
  if (!rows[0]) throw new HttpError(404, "Report not found.");
  const postId = rows[0].post_id;
  await sql.begin(async (tx) => {
    if (postId && b.action !== "dismiss") {
      const status = b.action === "hide" ? "hidden" : b.action === "remove" ? "removed" : "active";
      await tx`update posts set status = ${status}, updated_at = now() where id = ${postId}`;
    }
    await tx`update reports set status = ${b.action === "dismiss" || b.action === "restore" ? "dismissed" : "actioned"},
             resolved_by = ${admin.id}, resolved_at = now() where id = ${b.reportId}`;
    await tx`insert into admin_audit_log (admin_id, action, target_type, target_id, details)
             values (${admin.id}, ${`report_${b.action}`}, 'post', ${postId ?? b.reportId}, ${tx.json({ reportId: b.reportId })})`;
  });
  return json({ ok: true });
});
