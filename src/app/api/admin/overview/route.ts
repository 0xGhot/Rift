import { json, route, requireAdmin } from "@/lib/server/http";
import { sql } from "@/lib/server/db";
import { listPerpMarkets } from "@/lib/phoenix/server";
import { listCategories, worldConfigured } from "@/lib/world/server";

async function probe(fn: () => Promise<unknown>) {
  const t = Date.now();
  try {
    await fn();
    return { ok: true, ms: Date.now() - t, error: null as string | null };
  } catch (e) {
    return { ok: false, ms: Date.now() - t, error: (e as Error).message };
  }
}

export const GET = route(async () => {
  await requireAdmin();
  const [counts] = await sql`
    select (select count(*)::int from users) as users, (select count(*)::int from posts) as posts,
      (select count(*)::int from trades) as trades, (select count(*)::int from reports where status = 'open') as open_reports,
      (select count(*)::int from transactions where status = 'failed') as failed_txs`;
  const [failed, audit, phoenix, world] = await Promise.all([
    sql`select t.id, t.transaction_signature, t.transaction_type, t.provider, t.error, t.created_at, u.username
        from transactions t join users u on u.id = t.user_id where t.status = 'failed' order by t.created_at desc limit 50`,
    sql`select a.id, a.action, a.target_type, a.target_id, a.details, a.created_at, u.username as admin
        from admin_audit_log a join users u on u.id = a.admin_id order by a.created_at desc limit 50`,
    probe(() => listPerpMarkets()),
    worldConfigured() ? probe(() => listCategories()) : Promise.resolve({ ok: false, ms: 0, error: "WORLD_API_KEY not set" }),
  ]);
  return json({ counts, failed, audit, providers: { phoenix, world } });
});
