import { z } from "zod";
import { json, route, requireUser, parseBody } from "@/lib/server/http";
import { getMarket } from "@/lib/predictions/jupiter";
import { submitPredictionTx } from "@/lib/server/predictions";
import { rateLimit } from "@/lib/server/ratelimit";
import { sql } from "@/lib/server/db";

const Body = z.object({
  signedTransaction: z.string().min(100).max(10_000),
  context: z.record(z.string(), z.unknown()).nullish(),
  ticker: z.string().max(120),
  outcome: z.enum(["yes", "no"]),
  amount: z.number().positive().max(100_000),
  avgPrice: z.number().positive().max(1).nullish(),
});

/** Executes a wallet-signed buy through Jupiter, verifies it on-chain, then records the participation. */
export const POST = route(async (req: Request) => {
  const user = await requireUser();
  rateLimit(`psubmit:${user.id}`, 30, 60_000);
  const b = await parseBody(req, Body);
  const market = await getMarket(b.ticker);
  const signature = await submitPredictionTx(user, "prediction_buy", b.signedTransaction, b.context, {
    ticker: market.ticker,
    outcome: b.outcome,
    amount: b.amount,
  });
  const [row] = await sql<{ id: string }[]>`
    insert into predictions (user_id, provider, provider_market_id, market_title, selected_outcome, participation_amount, avg_price, tx_signature, status)
    values (${user.id}, 'jupiter', ${market.ticker}, ${market.title}, ${b.outcome}, ${b.amount}, ${b.avgPrice ?? null}, ${signature}, 'open')
    on conflict (tx_signature) do update set status = 'open' returning id`;
  return json({ signature, participationId: row.id });
});
