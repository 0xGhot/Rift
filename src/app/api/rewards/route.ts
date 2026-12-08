import { json, route, requireUser } from "@/lib/server/http";
import { sql } from "@/lib/server/db";
import { serverEnv } from "@/lib/server/env";
import { referralCode, releaseHeld } from "@/lib/server/rewards";

/** The user's Plays rewards: balances, every reward with its trade, and their invite link stats. */
export const GET = route(async () => {
  const user = await requireUser();
  await releaseHeld();
  const [code, [summary], history, [refs]] = await Promise.all([
    referralCode(user.id),
    sql`
      select coalesce(sum(amount) filter (where status in ('pending', 'claimable', 'paid')), 0)::float8 as total,
        coalesce(sum(amount) filter (where status = 'pending'), 0)::float8 as pending,
        coalesce(sum(amount) filter (where status = 'claimable'), 0)::float8 as claimable,
        coalesce(sum(amount) filter (where status = 'paid'), 0)::float8 as paid,
        (count(*) filter (where status = 'accruing'))::int as accruing,
        coalesce(sum(amount) filter (where kind = 'creator' and status <> 'void'), 0)::float8 as from_plays,
        coalesce(sum(amount) filter (where kind = 'tail_rebate' and status <> 'void'), 0)::float8 as from_cashback,
        coalesce(sum(amount) filter (where kind = 'referral' and status <> 'void'), 0)::float8 as from_referrals
      from rewards where user_id = ${user.id}`,
    sql`
      select r.id, r.kind, r.status, r.amount::float8, r.share::float8, r.roi::float8, r.eligible_fee::float8, r.note,
        r.post_id, r.created_at, r.settled_at, r.claimable_at, r.payout_signature,
        u.username as trader, t.market_id as market, t.direction, t.leverage::float8, t.status as trade_status
      from rewards r join users u on u.id = r.trader_id join trades t on t.id = r.trade_id
      where r.user_id = ${user.id} order by r.created_at desc limit 100`,
    sql`
      select (select count(*)::int from users where referred_by = ${user.id}) as invited,
        (select count(distinct trader_id)::int from rewards where user_id = ${user.id} and kind = 'referral') as trading`,
  ]);
  return json({
    summary,
    history,
    referral: { code, ...refs },
    program: {
      active: Boolean(serverEnv.phoenixBuilderAuthority()) && serverEnv.phoenixBuilderFeeBps() > 0,
      builderFeeBps: serverEnv.phoenixBuilderFeeBps(),
    },
  });
});
