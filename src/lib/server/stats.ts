import "server-only";
import { sql } from "./db";
import type { TraderStats } from "@/lib/types";

/** Performance is derived only from trades RIFT verified on-chain via Phoenix. */
export async function traderStats(userId: string): Promise<TraderStats> {
  const [r] = await sql<TraderStats[]>`
    select
      count(*)::int as verified_trades,
      count(*) filter (where status <> 'open')::int as closed_trades,
      count(*) filter (where status <> 'open' and realized_pnl > 0)::int as wins,
      coalesce(sum(realized_pnl) filter (where status <> 'open'), 0)::float8 as realized_pnl,
      (sum(realized_pnl) filter (where status <> 'open') / nullif(sum(collateral) filter (where status <> 'open'), 0))::float8 as return_on_collateral,
      (count(*) filter (where status <> 'open' and realized_pnl > 0)::float8 / nullif(count(*) filter (where status <> 'open'), 0)) as win_rate,
      count(*) filter (where status = 'open')::int as open_trades,
      (select count(*)::int from predictions where user_id = ${userId} and status = 'resolved') as prediction_calls,
      (select count(*)::int from predictions where user_id = ${userId} and status = 'resolved' and resolved_outcome = selected_outcome) as prediction_correct
    from trades where user_id = ${userId}`;
  return r;
}

import type { LeaderRow } from "./stats-types";
export type { LeaderRow };

export async function leaderboard(window: "24h" | "7d" | "30d" | "all", metric: "pnl" | "roi" | "winrate" | "predictions", viewerId: string | null) {
  const since = window === "all" ? null : window === "24h" ? "1 day" : window === "7d" ? "7 days" : "30 days";
  const order =
    metric === "roi"
      ? sql`return_on_collateral desc nulls last`
      : metric === "winrate"
        ? sql`win_rate desc nulls last, closed_trades desc`
        : metric === "predictions"
          ? sql`prediction_accuracy desc nulls last, prediction_calls desc`
          : sql`realized_pnl desc`;
  const rows = await sql<(LeaderRow & { prediction_calls: number })[]>`
    with t as (
      select user_id, realized_pnl, collateral, market_id from trades
      where status <> 'open' ${since ? sql`and closed_at > now() - ${since}::interval` : sql``}
    ), agg as (
      select user_id,
        sum(realized_pnl)::float8 as realized_pnl,
        (sum(realized_pnl) / nullif(sum(collateral), 0))::float8 as return_on_collateral,
        (count(*) filter (where realized_pnl > 0))::float8 / nullif(count(*), 0) as win_rate,
        count(*)::int as closed_trades,
        (array_agg(distinct market_id))[1:4] as markets
      from t group by user_id
    ), preds as (
      select user_id, count(*)::int as prediction_calls,
        (count(*) filter (where resolved_outcome = selected_outcome))::float8 / nullif(count(*), 0) as prediction_accuracy
      from predictions where status = 'resolved' ${since ? sql`and resolved_at > now() - ${since}::interval` : sql``}
      group by user_id
    )
    select u.id as user_id, u.username, u.display_name, u.avatar_url, u.is_verified,
      coalesce(a.realized_pnl, 0) as realized_pnl, a.return_on_collateral, a.win_rate,
      coalesce(a.closed_trades, 0) as closed_trades, coalesce(a.markets, '{}') as markets,
      p.prediction_accuracy, coalesce(p.prediction_calls, 0) as prediction_calls,
      ${viewerId ? sql`exists(select 1 from follows f where f.follower_id = ${viewerId} and f.following_id = u.id)` : sql`false`} as viewer_follows
    from users u
    left join agg a on a.user_id = u.id
    left join preds p on p.user_id = u.id
    where not u.is_suspended and ${metric === "predictions" ? sql`p.user_id is not null` : sql`a.user_id is not null`}
    order by ${order}
    limit 100`;
  return rows.map((r, i) => ({ ...r, rank: i + 1 }));
}
