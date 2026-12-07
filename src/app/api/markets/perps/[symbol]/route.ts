import { json, route } from "@/lib/server/http";
import { getPerpMarket } from "@/lib/phoenix/server";
import { sql } from "@/lib/server/db";

type Ctx = { params: Promise<{ symbol: string }> };

export const GET = route(async (_req: Request, ctx: Ctx) => {
  const { symbol } = await ctx.params;
  const market = await getPerpMarket(symbol);
  // "Rift": how RIFT callers are split on this market right now (open theses + open verified positions).
  const [split] = await sql<{ long: number; short: number; callouts: number; traders: number }[]>`
    with sides as (
      select t.direction, p.user_id from theses t join posts p on p.id = t.post_id
        where t.market_symbol = ${market.symbol} and t.status = 'open' and p.status = 'active'
      union all
      select direction, user_id from trades where market_id = ${market.symbol} and status = 'open' and post_id is not null
    )
    select count(*) filter (where direction = 'long')::int as long,
           count(*) filter (where direction = 'short')::int as short,
           (select count(*)::int from posts where market_type = 'perp' and market_id = ${market.symbol} and status = 'active') as callouts,
           count(distinct user_id)::int as traders
    from sides`;
  return json({ market, rift: split });
});
