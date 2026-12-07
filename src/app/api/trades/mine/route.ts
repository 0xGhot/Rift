import { json, route, requireUser } from "@/lib/server/http";
import { sql } from "@/lib/server/db";

/** Verified positions / participations the user can attach to a new callout. */
export const GET = route(async () => {
  const user = await requireUser();
  const [trades, predictions] = await Promise.all([
    sql`select id, market_id, direction, leverage, position_size, entry_price, status, opened_at
        from trades where user_id = ${user.id} and post_id is null order by opened_at desc limit 30`,
    sql`select id, provider_market_id, market_title, selected_outcome, participation_amount, status, created_at
        from predictions where user_id = ${user.id} and post_id is null and tx_signature is not null order by created_at desc limit 30`,
  ]);
  return json({ trades, predictions });
});
