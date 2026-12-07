import { json, route } from "@/lib/server/http";
import { normalizeSymbol } from "@/lib/phoenix/server";
import { sql } from "@/lib/server/db";
import { getSessionUser } from "@/lib/server/session";

type Ctx = { params: Promise<{ symbol: string }> };

/**
 * RIFT activity on a market, for the chart overlay and Positions tab:
 *  - levels: where RIFT traders' verified open positions entered, and their TP/SL
 *  - pins: when and at what reference price callouts were published
 *  - positions: verified positions shared publicly in callouts (+ the viewer's own)
 */
export const GET = route(async (_req: Request, ctx: Ctx) => {
  const { symbol } = await ctx.params;
  const sym = normalizeSymbol(symbol);
  const viewer = await getSessionUser();
  const [levels, pins, positions] = await Promise.all([
    sql`
      select kind, price::float8, count(*)::int as traders, sum(notional)::float8 as notional from (
        select 'entry' as kind, round(entry_price::numeric, 6) as price, position_size as notional from trades
          where market_id = ${sym} and status = 'open' and entry_price is not null
        union all
        select 'tp', take_profit, position_size from trades where market_id = ${sym} and status = 'open' and take_profit is not null
        union all
        select 'sl', stop_loss, position_size from trades where market_id = ${sym} and status = 'open' and stop_loss is not null
      ) x group by kind, price order by traders desc limit 12`,
    sql`
      select p.id, p.created_at, t.direction, t.reference_price::float8 as price, u.username, u.avatar_url
      from posts p join theses t on t.post_id = p.id join users u on u.id = p.user_id
      where t.market_symbol = ${sym} and p.status = 'active' and t.reference_price is not null
      order by p.created_at desc limit 40`,
    sql`
      select tr.id, tr.direction, tr.leverage, tr.position_size, tr.entry_price, tr.exit_price, tr.realized_pnl, tr.status,
        tr.size_base, tr.opened_at, tr.closed_at, tr.post_id, tr.execution_id,
        json_build_object('username', u.username, 'avatar_url', u.avatar_url, 'is_verified', u.is_verified) as author
      from trades tr join users u on u.id = tr.user_id
      where tr.market_id = ${sym} and (tr.post_id is not null ${viewer ? sql`or tr.user_id = ${viewer.id}` : sql``})
      order by tr.opened_at desc limit 50`,
  ]);
  return json({ levels, pins, positions });
});
