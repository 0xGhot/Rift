import { json, route, requireUser } from "@/lib/server/http";
import { getPositions } from "@/lib/predictions/jupiter";
import { sql } from "@/lib/server/db";
import { syncPredictionStatuses } from "@/lib/server/predictions";

export const GET = route(async () => {
  const user = await requireUser();
  const tickers = await sql<{ t: string }[]>`
    select distinct provider_market_id as t from predictions where user_id = ${user.id} and status in ('opinion', 'open', 'closed')`;
  await syncPredictionStatuses(tickers.map((r) => r.t));
  const [positions, participations] = await Promise.all([
    getPositions(user.wallet_address),
    sql`select id, provider_market_id, market_title, selected_outcome, participation_amount, avg_price, tx_signature, status,
          resolved_outcome, created_at, post_id
        from predictions where user_id = ${user.id} and tx_signature is not null order by created_at desc limit 100`,
  ]);
  return json({ positions, participations });
});
