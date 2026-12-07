import { json, route, requireUser } from "@/lib/server/http";
import { sql } from "@/lib/server/db";
import { syncUserTrades } from "@/lib/server/perps";
import { getPositions } from "@/lib/phoenix/server";
import type { Trade } from "@/lib/types";

/**
 * The user's positions: RIFT-tracked trades (reconciled against Phoenix first)
 * plus any Phoenix positions opened elsewhere, which can be imported.
 */
export const GET = route(async (req: Request) => {
  const user = await requireUser();
  const scope = new URL(req.url).searchParams.get("scope") === "history" ? "history" : "open";
  let providerError: string | null = null;
  try {
    await syncUserTrades(user.id, user.wallet_address);
  } catch (e) {
    providerError = (e as Error).message;
  }
  const trades = await sql<(Trade & { post_id: string | null; copied_from_post_id: string | null })[]>`
    select id, market_id, direction, leverage, position_size, size_base, collateral, entry_price, exit_price, realized_pnl,
      fees, status, execution_id, close_signature, opened_at, closed_at, take_profit, stop_loss, post_id, copied_from_post_id
    from trades where user_id = ${user.id} and ${scope === "open" ? sql`status = 'open'` : sql`status <> 'open'`}
    order by ${scope === "open" ? sql`opened_at` : sql`closed_at`} desc limit 200`;
  let external: { positionId: string; marketSymbol: string; side: string; size: number; entry: number }[] = [];
  if (scope === "open" && !providerError) {
    try {
      const tracked = new Set(
        (await sql<{ p: string }[]>`select provider_position_id as p from trades where user_id = ${user.id} and provider_position_id is not null`).map((r) => r.p),
      );
      external = (await getPositions(user.wallet_address, "open"))
        .filter((p) => !tracked.has(p.positionId))
        .map((p) => ({
          positionId: p.positionId,
          marketSymbol: p.marketSymbol,
          side: p.side,
          size: Number(p.entrySize) - Number(p.exitSize || 0),
          entry: Number(p.avgEntryPrice),
        }));
    } catch (e) {
      providerError = (e as Error).message;
    }
  }
  return json({ trades, external, providerError });
});
