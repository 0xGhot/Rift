import { z } from "zod";
import { json, route, requireUser, parseBody } from "@/lib/server/http";
import { sql } from "@/lib/server/db";
import type { NotificationItem } from "@/lib/types";

export const GET = route(async () => {
  const user = await requireUser();
  const items = await sql<NotificationItem[]>`
    select n.id, n.type, n.reference_id, n.read_at, n.created_at,
      case when a.id is null then null else json_build_object('id', a.id, 'username', a.username, 'display_name', a.display_name,
        'avatar_url', a.avatar_url, 'is_verified', a.is_verified, 'x_handle', a.x_handle, 'wallet_address', a.wallet_address) end as actor
    from notifications n left join users a on a.id = n.actor_id
    where n.user_id = ${user.id} order by n.created_at desc limit 100`;
  return json({ items });
});

const Body = z.object({ ids: z.array(z.string().uuid()).max(200).optional(), all: z.boolean().optional() });

export const POST = route(async (req: Request) => {
  const user = await requireUser();
  const b = await parseBody(req, Body);
  if (b.all) await sql`update notifications set read_at = now() where user_id = ${user.id} and read_at is null`;
  else if (b.ids?.length) await sql`update notifications set read_at = now() where user_id = ${user.id} and id = any(${b.ids}::uuid[]) and read_at is null`;
  return json({ ok: true });
});
