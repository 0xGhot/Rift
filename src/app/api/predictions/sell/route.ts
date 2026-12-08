import { z } from "zod";
import { json, route, requireUser, parseBody } from "@/lib/server/http";
import { buildSellOrder } from "@/lib/predictions/jupiter";
import { submitPredictionTx } from "@/lib/server/predictions";
import { rateLimit } from "@/lib/server/ratelimit";

const Body = z.object({
  positionPubkey: z.string().min(32).max(44),
  signedTransaction: z.string().min(100).max(10_000).optional(),
  context: z.record(z.string(), z.unknown()).nullish(),
});

/**
 * Sells a whole prediction position. Without `signedTransaction` it builds the unsigned
 * sell for the user's wallet; with it, it executes the signed sell and verifies it on-chain.
 */
export const POST = route(async (req: Request) => {
  const user = await requireUser();
  rateLimit(`psell:${user.id}`, 30, 60_000);
  const b = await parseBody(req, Body);
  if (!b.signedTransaction) return json(await buildSellOrder(user.wallet_address, b.positionPubkey));
  const signature = await submitPredictionTx(user, "prediction_sell", b.signedTransaction, b.context, { positionPubkey: b.positionPubkey });
  return json({ signature });
});
