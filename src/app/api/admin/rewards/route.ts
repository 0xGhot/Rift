import { z } from "zod";
import { json, route, requireAdmin, parseBody, HttpError } from "@/lib/server/http";
import { sql } from "@/lib/server/db";

export const GET = route(async () => {
  await requireAdmin();
  const rewards = await sql`
    select r.*, c.username as creator, f.username as follower
    from creator_rewards r join users c on c.id = r.creator_id join users f on f.id = r.follower_id
    order by r.created_at desc limit 200`;
  return json({ rewards });
});

// Status transitions only. Amounts are computed from verified executions and cannot be edited.
const Body = z.object({
  rewardId: z.string().uuid(),
  status: z.enum(["claimable", "paid", "void"]),
  payoutSignature: z.string().min(64).max(90).optional(),
});

export const POST = route(async (req: Request) => {
  const admin = await requireAdmin();
  const b = await parseBody(req, Body);
  if (b.status === "paid" && !b.payoutSignature) throw new HttpError(400, "Record the payout transaction signature.");
  const rows = await sql`
    update creator_rewards set status = ${b.status}, payout_signature = ${b.payoutSignature ?? null},
      paid_at = ${b.status === "paid" ? sql`now()` : null}
    where id = ${b.rewardId} and status <> 'paid' and status <> 'void' returning id, creator_id`;
  if (!rows.length) throw new HttpError(409, "Reward is already final.");
  await sql`insert into admin_audit_log (admin_id, action, target_type, target_id, details)
            values (${admin.id}, ${`reward_${b.status}`}, 'creator_reward', ${b.rewardId}, ${sql.json({ payoutSignature: b.payoutSignature ?? null })})`;
  if (b.status === "claimable" || b.status === "paid") {
    await sql`insert into notifications (user_id, type, reference_id) values (${rows[0].creator_id}, 'reward', ${b.rewardId})`;
  }
  return json({ ok: true });
});
