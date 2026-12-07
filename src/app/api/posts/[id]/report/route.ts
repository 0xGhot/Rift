import { z } from "zod";
import { json, route, requireUser, parseBody, uuidParam } from "@/lib/server/http";
import { sql } from "@/lib/server/db";
import { rateLimit } from "@/lib/server/ratelimit";

type Ctx = { params: Promise<{ id: string }> };
const Body = z.object({ reason: z.enum(["spam", "scam", "harassment", "misleading", "other"]), details: z.string().max(500).optional() });

export const POST = route(async (req: Request, ctx: Ctx) => {
  const id = uuidParam((await ctx.params).id);
  const user = await requireUser();
  rateLimit(`report:${user.id}`, 10, 3600_000);
  const body = await parseBody(req, Body);
  const reason = body.details ? `${body.reason}: ${body.details}` : body.reason;
  await sql`insert into reports (reporter_id, post_id, reason) values (${user.id}, ${id}, ${reason}) on conflict do nothing`;
  return json({ ok: true });
});
