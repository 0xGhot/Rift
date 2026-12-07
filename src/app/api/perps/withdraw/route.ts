import { z } from "zod";
import { json, route, requireUser, parseBody } from "@/lib/server/http";
import { buildWithdrawIxs } from "@/lib/phoenix/server";

const Body = z.object({ amount: z.number().positive().max(10_000_000) });

export const POST = route(async (req: Request) => {
  const user = await requireUser();
  const { amount } = await parseBody(req, Body);
  return json({ instructions: await buildWithdrawIxs(user.wallet_address, amount) });
});
