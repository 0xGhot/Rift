import { z } from "zod";
import { json, route, requireUser, parseBody } from "@/lib/server/http";
import { buildBuyOrder, MIN_ORDER_USD } from "@/lib/predictions/jupiter";
import { rateLimit } from "@/lib/server/ratelimit";

const Body = z.object({ ticker: z.string().max(120), outcome: z.enum(["yes", "no"]), amount: z.number().min(MIN_ORDER_USD).max(100_000) });

/** Builds an unsigned buy order for the signed-in wallet. */
export const POST = route(async (req: Request) => {
  const user = await requireUser();
  rateLimit(`porder:${user.id}`, 30, 60_000);
  const b = await parseBody(req, Body);
  return json(await buildBuyOrder(user.wallet_address, b.ticker, b.outcome, b.amount));
});
