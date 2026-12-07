import { json, route, requireUser } from "@/lib/server/http";
import { sql } from "@/lib/server/db";
import { serverEnv } from "@/lib/server/env";

export const GET = route(async () => {
  const user = await requireUser();
  const [summary] = await sql`
    select coalesce(sum(reward_amount), 0)::float8 as total,
      coalesce(sum(reward_amount) filter (where status = 'pending'), 0)::float8 as pending,
      coalesce(sum(reward_amount) filter (where status = 'claimable'), 0)::float8 as claimable,
      coalesce(sum(reward_amount) filter (where status = 'paid'), 0)::float8 as paid
    from creator_rewards where creator_id = ${user.id} and status <> 'void'`;
  const history = await sql`
    select r.id, r.post_id, r.execution_id, r.eligible_platform_fee, r.reward_rate, r.reward_amount, r.status,
      r.created_at, r.paid_at, r.payout_signature, u.username as follower
    from creator_rewards r join users u on u.id = r.follower_id
    where r.creator_id = ${user.id} order by r.created_at desc limit 100`;
  return json({
    summary,
    history,
    program: {
      active: Boolean(serverEnv.phoenixBuilderAuthority()) && serverEnv.phoenixBuilderFeeBps() > 0,
      builderFeeBps: serverEnv.phoenixBuilderFeeBps(),
      creatorRate: serverEnv.creatorRewardRate(),
    },
  });
});
