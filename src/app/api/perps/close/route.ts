import { z } from "zod";
import { json, route, requireUser, parseBody, HttpError } from "@/lib/server/http";
import { buildCloseOrder } from "@/lib/phoenix/server";
import { sql } from "@/lib/server/db";

const Body = z.object({ tradeId: z.string().uuid() });

export const POST = route(async (req: Request) => {
  const user = await requireUser();
  const { tradeId } = await parseBody(req, Body);
  const rows = await sql<{ market_id: string; direction: "long" | "short"; size_base: number; status: string }[]>`
    select market_id, direction, size_base, status from trades where id = ${tradeId} and user_id = ${user.id}`;
  const t = rows[0];
  if (!t) throw new HttpError(404, "Position not found.");
  if (t.status !== "open") throw new HttpError(409, "This position is already closed.");
  return json({ instructions: await buildCloseOrder(user.wallet_address, t.market_id, t.direction, t.size_base) });
});
