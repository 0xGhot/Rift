import { z } from "zod";
import { json, route, requireUser, parseBody } from "@/lib/server/http";
import { confirmOpen, confirmClose, recordTx } from "@/lib/server/perps";
import { verifyTransaction } from "@/lib/solana/verify";
import { PHOENIX_PROGRAM_ID } from "@/lib/phoenix/server";

const Sig = z.string().min(64).max(90);
const Body = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("register"), signature: Sig }),
  z.object({ kind: z.literal("deposit"), signature: Sig, amount: z.number().positive() }),
  z.object({ kind: z.literal("withdraw"), signature: Sig, amount: z.number().positive() }),
  z.object({
    kind: z.literal("open"),
    signature: Sig,
    intent: z.object({
      symbol: z.string().max(20),
      direction: z.enum(["long", "short"]),
      collateral: z.number().positive(),
      leverage: z.number().min(1),
      takeProfit: z.number().positive().nullable().optional(),
      stopLoss: z.number().positive().nullable().optional(),
      postId: z.string().uuid().nullable().optional(),
      copiedFromPostId: z.string().uuid().nullable().optional(),
      riskPct: z.number().min(0).max(1).nullable().optional(),
    }),
  }),
  z.object({ kind: z.literal("close"), signature: Sig, tradeId: z.string().uuid() }),
]);

/** Server-side verification of every transaction the user signed. */
export const POST = route(async (req: Request) => {
  const user = await requireUser();
  const b = await parseBody(req, Body);
  if (b.kind === "open") return json(await confirmOpen(user, b.signature, b.intent));
  if (b.kind === "close") return json(await confirmClose(user, b.signature, b.tradeId));
  const type = b.kind === "register" ? "phoenix_register" : b.kind === "deposit" ? "phoenix_deposit" : "phoenix_withdraw";
  try {
    await verifyTransaction(b.signature, user.wallet_address, [PHOENIX_PROGRAM_ID]);
  } catch (e) {
    await recordTx(user.id, b.signature, type, "phoenix", "failed", "amount" in b ? { amount: b.amount } : undefined, (e as Error).message);
    throw e;
  }
  await recordTx(user.id, b.signature, type, "phoenix", "confirmed", "amount" in b ? { amount: b.amount } : undefined);
  return json({ status: "verified" });
});
