import "server-only";
import { sql } from "./db";
import { notify } from "./posts";
import { getMarket, worldConfigured } from "@/lib/world/server";

/** Applies provider-confirmed resolution to RIFT prediction records. Never resolves on its own. */
export async function syncPredictionStatuses(tickers: string[]) {
  if (!worldConfigured() || !tickers.length) return;
  for (const ticker of [...new Set(tickers)].slice(0, 25)) {
    let m;
    try {
      m = await getMarket(ticker);
    } catch {
      continue;
    }
    const outcome = m.result && ["yes", "no"].includes(m.result.toLowerCase()) ? m.result.toLowerCase() : null;
    if (m.status === "resolved" && outcome) {
      const changed = await sql<{ id: string; user_id: string; post_id: string | null }[]>`
        update predictions set status = 'resolved', resolved_outcome = ${outcome}, resolved_at = now()
        where provider_market_id = ${ticker} and status in ('opinion', 'open', 'closed') returning id, user_id, post_id`;
      for (const c of changed) await notify(c.user_id, null, "prediction_resolved", c.post_id ?? c.id);
    } else if (m.status === "cancelled") {
      await sql`update predictions set status = 'cancelled' where provider_market_id = ${ticker} and status in ('opinion', 'open', 'closed')`;
    } else if (m.status === "closed") {
      await sql`update predictions set status = 'closed' where provider_market_id = ${ticker} and status in ('opinion', 'open')`;
    }
  }
}
