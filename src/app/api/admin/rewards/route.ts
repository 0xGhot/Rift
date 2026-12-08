import { z } from "zod";
import { json, route, requireAdmin, parseBody, HttpError } from "@/lib/server/http";
import { sql } from "@/lib/server/db";
import { releaseHeld } from "@/lib/server/rewards";

/** Payout queue: claimable balances per user (paid in one USDC transfer each), plus recent rewards. */
export const GET = route(async () => {
  await requireAdmin();
  await releaseHeld();
  const [payouts, recent] = await Promise.all([
    sql`
      select u.id as user_id, u.username, u.wallet_address, sum(r.amount)::float8 as amount, count(*)::int as rewards
      from rewards r join users u on u.id = r.user_id
      where r.status = 'claimable' group by u.id order by sum(r.amount) desc limit 200`,
    sql`
      select r.id, r.kind, r.status, r.amount::float8, r.eligible_fee::float8, r.roi::float8, r.note, r.created_at,
        r.payout_signature, rec.username as recipient, tr.username as trader, t.market_id as market
      from rewards r join users rec on rec.id = r.user_id join users tr on tr.id = r.trader_id join trades t on t.id = r.trade_id
      order by r.created_at desc limit 200`,
  ]);
  return json({ payouts, recent });
});

// Status transitions only. Amounts come from verified Phoenix fills and cannot be edited.
const Body = z.discriminatedUnion("action", [
  // Record one USDC transfer that paid all of a user's claimable rewards.
  z.object({ action: z.literal("pay"), userId: z.string().uuid(), payoutSignature: z.string().min(64).max(90) }),
  z.object({ action: z.literal("void"), rewardId: z.string().uuid() }),
]);

export const POST = route(async (req: Request) => {
  const admin = await requireAdmin();
  const b = await parseBody(req, Body);
  if (b.action === "pay") {
    const rows = await sql<{ id: string; amount: number }[]>`
      update rewards set status = 'paid', payout_signature = ${b.payoutSignature}, paid_at = now()
      where user_id = ${b.userId} and status = 'claimable' returning id, amount::float8`;
    if (!rows.length) throw new HttpError(409, "Nothing claimable for this user.");
    const total = rows.reduce((s, r) => s + r.amount, 0);
    await sql`insert into admin_audit_log (admin_id, action, target_type, target_id, details)
              values (${admin.id}, 'reward_paid', 'user', ${b.userId},
                      ${sql.json({ payoutSignature: b.payoutSignature, total, rewards: rows.map((r) => r.id) })})`;
    await sql`insert into notifications (user_id, type, reference_id) values (${b.userId}, 'reward', ${rows[0].id})`;
    return json({ ok: true, paid: rows.length, total });
  }
  const rows = await sql`
    update rewards set status = 'void', note = coalesce(note, 'Voided by RIFT') where id = ${b.rewardId}
      and status not in ('paid', 'void') returning id`;
  if (!rows.length) throw new HttpError(409, "Reward is already final.");
  await sql`insert into admin_audit_log (admin_id, action, target_type, target_id) values (${admin.id}, 'reward_void', 'reward', ${b.rewardId})`;
  return json({ ok: true });
});
