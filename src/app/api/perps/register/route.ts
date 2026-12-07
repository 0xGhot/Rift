import { z } from "zod";
import { json, route, requireUser, parseBody } from "@/lib/server/http";
import { buildRegisterIxs, sendRegisterTx } from "@/lib/phoenix/server";
import { recordTx } from "@/lib/server/perps";
import { rateLimit } from "@/lib/server/ratelimit";

// GET: unsigned register instructions. POST: wallet-signed tx → Phoenix co-signs and submits.
export const GET = route(async () => {
  const user = await requireUser();
  return json({ instructions: await buildRegisterIxs(user.wallet_address) });
});

const Body = z.object({ transaction: z.string().min(100).max(5000) });

export const POST = route(async (req: Request) => {
  const user = await requireUser();
  rateLimit(`register:${user.id}`, 5, 60_000);
  const { transaction } = await parseBody(req, Body);
  const { signature } = await sendRegisterTx(user.wallet_address, transaction);
  await recordTx(user.id, signature, "phoenix_register", "phoenix", "submitted");
  return json({ signature });
});
