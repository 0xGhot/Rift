import { z } from "zod";
import { json, route, requireUser, parseBody } from "@/lib/server/http";
import { submitViaLander, getMarket, WORLD_PROGRAM_ID } from "@/lib/world/server";
import { verifyTransaction } from "@/lib/solana/verify";
import { recordTx } from "@/lib/server/perps";
import { sql } from "@/lib/server/db";

const Body = z.object({
  signedTransaction: z.string().min(100).max(10_000),
  ticker: z.string().max(120),
  outcome: z.enum(["yes", "no"]),
  amount: z.number().positive(),
  expectedShares: z.number().nonnegative().optional(),
});

/** Submits the wallet-signed order via World's Lander, then verifies it on-chain before recording. */
export const POST = route(async (req: Request) => {
  const user = await requireUser();
  const b = await parseBody(req, Body);
  const market = await getMarket(b.ticker);
  const signature = await submitViaLander(b.signedTransaction);
  await recordTx(user.id, signature, "prediction_buy", "world", "submitted", { ticker: b.ticker, outcome: b.outcome, amount: b.amount });
  try {
    await verifyTransaction(signature, user.wallet_address, [WORLD_PROGRAM_ID]);
  } catch (e) {
    await recordTx(user.id, signature, "prediction_buy", "world", "failed", undefined, (e as Error).message);
    throw e;
  }
  await recordTx(user.id, signature, "prediction_buy", "world", "confirmed");
  const avg = b.expectedShares ? b.amount / b.expectedShares : null;
  const [row] = await sql<{ id: string }[]>`
    insert into predictions (user_id, provider, provider_market_id, market_title, selected_outcome, participation_amount, avg_price, tx_signature, status)
    values (${user.id}, 'world', ${market.ticker}, ${market.title}, ${b.outcome}, ${b.amount}, ${avg}, ${signature}, 'open')
    on conflict (tx_signature) do update set status = 'open' returning id`;
  return json({ signature, participationId: row.id });
});
