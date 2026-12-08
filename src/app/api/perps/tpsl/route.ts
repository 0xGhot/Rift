import { z } from "zod";
import { json, route, requireUser, parseBody, HttpError } from "@/lib/server/http";
import { sql } from "@/lib/server/db";
import { buildSetProtection, getPerpMarket, PHOENIX_PROGRAM_ID } from "@/lib/phoenix/server";
import { verifyTransaction } from "@/lib/solana/verify";
import { rateLimit } from "@/lib/server/ratelimit";

const Price = z.number().positive().finite().nullable();
const Body = z.object({
  tradeId: z.string().uuid(),
  takeProfit: Price,
  stopLoss: Price,
  signature: z.string().min(64).max(90).optional(),
});

/**
 * Sets or clears the take-profit / stop-loss of an open position.
 * Without `signature`: validates and returns the instructions to sign.
 * With it: verifies the signed transaction landed on Phoenix, then saves the new levels.
 */
export const POST = route(async (req: Request) => {
  const user = await requireUser();
  rateLimit(`tpsl:${user.id}`, 30, 60_000);
  const b = await parseBody(req, Body);
  const [t] = await sql<{ market_id: string; direction: "long" | "short"; status: string }[]>`
    select market_id, direction, status from trades where id = ${b.tradeId} and user_id = ${user.id}`;
  if (!t) throw new HttpError(404, "Position not found.");
  if (t.status !== "open") throw new HttpError(409, "This position is already closed.");

  if (b.signature) {
    await verifyTransaction(b.signature, user.wallet_address, [PHOENIX_PROGRAM_ID]);
    await sql`update trades set take_profit = ${b.takeProfit}, stop_loss = ${b.stopLoss}, updated_at = now()
              where id = ${b.tradeId} and user_id = ${user.id}`;
    return json({ status: "verified" });
  }

  const market = await getPerpMarket(t.market_id);
  const mark = market.markPrice;
  const long = t.direction === "long";
  if (mark && b.takeProfit != null && (long ? b.takeProfit <= mark : b.takeProfit >= mark)) {
    throw new HttpError(400, `Take-profit must be ${long ? "above" : "below"} the current price.`);
  }
  if (mark && b.stopLoss != null && (long ? b.stopLoss >= mark : b.stopLoss <= mark)) {
    throw new HttpError(400, `Stop-loss must be ${long ? "below" : "above"} the current price.`);
  }
  return json({ instructions: await buildSetProtection(user.wallet_address, t.market_id, t.direction, b.takeProfit, b.stopLoss) });
});
