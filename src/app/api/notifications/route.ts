import { z } from "zod";
import { json, route, requireUser, parseBody } from "@/lib/server/http";
import { sql } from "@/lib/server/db";
import type { NotificationItem } from "@/lib/types";

/**
 * The inbox, with what each notification is about: the position (market, side, leverage, why it
 * closed, PnL), the play (market, excerpt), the copier's trade, or the prediction's result.
 */
export const GET = route(async () => {
  const user = await requireUser();
  const items = await sql<NotificationItem[]>`
    select n.id, n.type, n.reference_id, n.read_at, n.created_at,
      case when a.id is null then null else json_build_object('id', a.id, 'username', a.username, 'display_name', a.display_name,
        'avatar_url', a.avatar_url, 'is_verified', a.is_verified, 'x_handle', a.x_handle, 'wallet_address', a.wallet_address) end as actor,
      case
        when n.type = 'position_event' then (
          select json_build_object('market', t.market_id, 'direction', t.direction, 'leverage', t.leverage, 'status', t.status,
            'close_reason', t.close_reason, 'pnl', t.realized_pnl, 'collateral', t.collateral, 'exit_price', t.exit_price,
            'post_id', t.post_id)
          from trades t where t.id = r.ref)
        when n.type = 'copy_executed' then (
          select json_build_object('market', p.market_id, 'excerpt', left(p.content, 140), 'post_id', p.id,
            'direction', c.direction, 'leverage', c.leverage, 'size', c.position_size)
          from posts p
          left join lateral (
            select direction, leverage, position_size from trades c
            where c.copied_from_post_id = p.id and c.user_id = n.actor_id
            order by abs(extract(epoch from c.opened_at - n.created_at)) limit 1
          ) c on true
          where p.id = r.ref)
        when n.type in ('prediction_resolved', 'prediction_update') then (
          select json_build_object('title', pr.market_title, 'outcome', pr.selected_outcome, 'result', pr.resolved_outcome,
            'post_id', pr.post_id)
          from predictions pr where pr.post_id = r.ref or pr.id = r.ref limit 1)
        when n.type = 'reward' then (
          select json_build_object('reward_kind', rw.kind, 'amount', rw.amount, 'status', rw.status, 'roi', rw.roi,
            'market', t.market_id, 'direction', t.direction, 'leverage', t.leverage, 'trader', tu.username, 'post_id', rw.post_id)
          from rewards rw join trades t on t.id = rw.trade_id join users tu on tu.id = rw.trader_id
          where rw.id = r.ref)
        when n.type in ('like', 'comment', 'reply', 'repost', 'new_callout') then (
          select json_build_object('market', p.market_id, 'excerpt', left(p.content, 140), 'post_id', p.id)
          from posts p where p.id = r.ref)
      end as detail
    from notifications n
    left join users a on a.id = n.actor_id
    cross join lateral (
      select case when n.reference_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then n.reference_id::uuid end as ref
    ) r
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
