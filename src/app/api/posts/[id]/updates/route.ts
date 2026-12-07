import { z } from "zod";
import { json, route, requireUser, parseBody, HttpError, uuidParam } from "@/lib/server/http";
import { sql } from "@/lib/server/db";
import { getMarkPrices } from "@/lib/phoenix/server";

type Ctx = { params: Promise<{ id: string }> };

// Theses are immutable after publishing. Authors append timestamped updates instead.
const Body = z.object({
  field: z.enum(["target_price", "stop_loss", "status", "note"]),
  value: z.string().max(40).optional(),
  note: z.string().trim().max(280).optional(),
});

export const POST = route(async (req: Request, ctx: Ctx) => {
  const id = uuidParam((await ctx.params).id);
  const user = await requireUser();
  const body = await parseBody(req, Body);
  const rows = await sql<{ id: string; market_symbol: string; target_price: number | null; stop_loss: number | null; status: string }[]>`
    select t.id, t.market_symbol, t.target_price, t.stop_loss, t.status from theses t join posts p on p.id = t.post_id
    where p.id = ${id} and p.user_id = ${user.id}`;
  const t = rows[0];
  if (!t) throw new HttpError(404, "Trade idea not found.");
  if (t.status === "closed") throw new HttpError(409, "This trade idea is already closed.");
  let oldValue: string | null = null;
  let newValue: string | null = body.value ?? null;
  if (body.field === "target_price" || body.field === "stop_loss") {
    const n = Number(body.value);
    if (!Number.isFinite(n) || n <= 0) throw new HttpError(400, "Enter a valid price.");
    oldValue = t[body.field] != null ? String(t[body.field]) : null;
    newValue = String(n);
  }
  if (body.field === "status") {
    oldValue = t.status;
    newValue = "closed";
  }
  if (body.field === "note" && !body.note) throw new HttpError(400, "Write a note.");
  // Freeze the idea's result at the live mark when it is closed.
  const closePrice = body.field === "status" ? ((await getMarkPrices().catch(() => ({}) as Record<string, number>))[t.market_symbol] ?? null) : null;
  await sql.begin(async (tx) => {
    await tx`insert into thesis_updates (thesis_id, field, old_value, new_value, note)
             values (${t.id}, ${body.field}, ${oldValue}, ${newValue}, ${body.note ?? null})`;
    if (body.field === "status") await tx`update theses set status = 'closed', closed_at = now(), close_price = ${closePrice} where id = ${t.id}`;
  });
  return json({ ok: true });
});
