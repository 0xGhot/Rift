import { z } from "zod";
import { json, route, requireUser, parseBody } from "@/lib/server/http";
import { buildOpenOrder } from "@/lib/phoenix/server";
import { rateLimit } from "@/lib/server/ratelimit";

const Body = z.object({
  symbol: z.string().max(20),
  direction: z.enum(["long", "short"]),
  collateral: z.number().min(1, "Minimum collateral is $1").max(1_000_000),
  leverage: z.number().min(1).max(200),
  takeProfit: z.number().positive().nullable().optional(),
  stopLoss: z.number().positive().nullable().optional(),
});

/** Returns a quote plus unsigned instructions. Nothing executes until the wallet signs. */
export const POST = route(async (req: Request) => {
  const user = await requireUser();
  rateLimit(`order:${user.id}`, 30, 60_000);
  const b = await parseBody(req, Body);
  const build = await buildOpenOrder({
    wallet: user.wallet_address,
    symbol: b.symbol,
    direction: b.direction,
    collateralUsd: b.collateral,
    leverage: b.leverage,
    takeProfit: b.takeProfit ?? null,
    stopLoss: b.stopLoss ?? null,
  });
  return json(build);
});
