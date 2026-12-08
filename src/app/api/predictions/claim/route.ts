import { z } from "zod";
import { json, route, requireUser, parseBody } from "@/lib/server/http";
import { buildClaim } from "@/lib/predictions/jupiter";
import { submitPredictionTx } from "@/lib/server/predictions";
import { rateLimit } from "@/lib/server/ratelimit";

const Body = z.object({
  positionPubkey: z.string().min(32).max(44),
  signedTransaction: z.string().min(100).max(10_000).optional(),
});

/**
 * Claims the payout of a winning position ($1 per contract). Without `signedTransaction`
 * it builds the claim for the user's wallet; with it, it sends the signed claim and verifies it.
 */
export const POST = route(async (req: Request) => {
  const user = await requireUser();
  rateLimit(`pclaim:${user.id}`, 20, 60_000);
  const b = await parseBody(req, Body);
  if (!b.signedTransaction) return json(await buildClaim(user.wallet_address, b.positionPubkey));
  const signature = await submitPredictionTx(user, "prediction_claim", b.signedTransaction, null, { positionPubkey: b.positionPubkey });
  return json({ signature });
});
