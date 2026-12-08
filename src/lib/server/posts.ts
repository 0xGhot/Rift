import "server-only";
import { sql } from "./db";
import type { FeedPost } from "@/lib/types";

export type FeedFilters = {
  market?: "perp" | "prediction" | null;
  dir?: "long" | "short" | null;
  state?: "open" | "closed" | null;
  followingOnly?: boolean;
};

export type FeedQuery = {
  tab: "callouts" | "following" | "best";
  viewerId: string | null;
  filters: FeedFilters;
  cursor?: string | null;
  limit?: number;
  authorId?: string | null;
  marketType?: "perp" | "prediction" | null;
  marketId?: string | null;
  sort?: "new" | "liked" | "viewed" | "performance" | "foryou";
  postIds?: string[];
  includeHidden?: boolean;
};

const PAGE = 20;

/**
 * Single feed query used by the home feed, profiles, market pages and post detail.
 * Returns hydrated posts (author, thesis, verified trade, prediction, viewer state).
 */
export async function queryFeed(q: FeedQuery): Promise<{ posts: FeedPost[]; nextCursor: string | null }> {
  const limit = Math.min(q.limit ?? PAGE, 50);
  const viewer = q.viewerId;
  const f = q.filters;

  const sortMode = q.tab === "best" ? "best" : q.sort && q.sort !== "new" && q.sort !== "foryou" ? q.sort : q.sort === "foryou" ? "best" : "new";
  const offset = sortMode === "new" ? 0 : Number(q.cursor || 0) || 0;
  let cursorTs: string | null = null;
  let cursorId: string | null = null;
  if (sortMode === "new" && q.cursor) {
    const [ts, id] = q.cursor.split("|");
    if (ts && id) {
      cursorTs = ts;
      cursorId = id;
    }
  }

  const followingClause =
    (q.tab === "following" || f.followingOnly) && viewer
      ? sql`and (p.user_id in (select following_id from follows where follower_id = ${viewer})
              or exists (select 1 from reposts r join follows fo on fo.following_id = r.user_id
                         where r.post_id = p.id and fo.follower_id = ${viewer}))`
      : (q.tab === "following" || f.followingOnly) && !viewer
        ? sql`and false`
        : sql``;

  const dirExpr = sql`coalesce(t.direction, tr.direction)`;
  const openExpr = sql`(case
      when tr.id is not null then tr.status = 'open'
      when t.id is not null then t.status = 'open'
      when pr.id is not null then pr.status in ('opinion', 'open')
      else true end)`;

  const scoreExpr = sql`(
      (p.like_count * 2 + p.repost_count * 3 + p.comment_count * 2 + ln(1 + p.view_count))
      / power(extract(epoch from (now() - p.created_at)) / 3600 + 2, 1.3)
      + (case when tr.id is not null then 1.5 else 0 end)
      + (case when tr.realized_pnl > 0 then 2 else 0 end)
    )`;

  const order =
    sortMode === "best"
      ? sql`order by ${scoreExpr} desc, p.created_at desc`
      : sortMode === "liked"
        ? sql`order by p.like_count desc, p.created_at desc`
        : sortMode === "viewed"
          ? sql`order by p.view_count desc, p.created_at desc`
          : sortMode === "performance"
            ? sql`order by coalesce(tr.realized_pnl / nullif(tr.collateral, 0), -1e9) desc, p.created_at desc`
            : sql`order by p.created_at desc, p.id desc`;

  const rows = await sql<RawRow[]>`
    select
      p.id, p.content, p.post_type, p.market_type, p.market_id, p.media_url, p.status,
      p.like_count, p.repost_count, p.comment_count, p.view_count, p.created_at,
      json_build_object('id', u.id, 'username', u.username, 'display_name', u.display_name,
        'avatar_url', u.avatar_url, 'is_verified', u.is_verified, 'x_handle', u.x_handle,
        'wallet_address', u.wallet_address) as author,
      case when t.id is null then null else json_build_object(
        'id', t.id, 'market_symbol', t.market_symbol, 'direction', t.direction,
        'entry_price', t.entry_price, 'entry_price_high', t.entry_price_high,
        'target_price', t.target_price, 'stop_loss', t.stop_loss, 'leverage', t.leverage,
        'reference_price', t.reference_price, 'close_price', t.close_price, 'status', t.status, 'published_at', t.published_at,
        'updates', coalesce((select json_agg(json_build_object('field', tu.field, 'old_value', tu.old_value,
            'new_value', tu.new_value, 'note', tu.note, 'created_at', tu.created_at) order by tu.created_at)
          from thesis_updates tu where tu.thesis_id = t.id), '[]'::json)
      ) end as thesis,
      case when tr.id is null then null else json_build_object(
        'id', tr.id, 'market_id', tr.market_id, 'direction', tr.direction, 'leverage', tr.leverage,
        'position_size', tr.position_size, 'size_base', tr.size_base, 'collateral', tr.collateral,
        'entry_price', tr.entry_price, 'exit_price', tr.exit_price, 'realized_pnl', tr.realized_pnl,
        'fees', tr.fees, 'status', tr.status, 'execution_id', tr.execution_id,
        'close_signature', tr.close_signature, 'opened_at', tr.opened_at, 'closed_at', tr.closed_at,
        'take_profit', tr.take_profit, 'stop_loss', tr.stop_loss, 'risk_pct', tr.risk_pct, 'close_reason', tr.close_reason
      ) end as trade,
      case when pr.id is null then null else json_build_object(
        'id', pr.id, 'provider', pr.provider, 'provider_market_id', pr.provider_market_id,
        'market_title', pr.market_title, 'selected_outcome', pr.selected_outcome,
        'participation_amount', pr.participation_amount, 'avg_price', pr.avg_price,
        'tx_signature', pr.tx_signature, 'status', pr.status
      ) end as prediction,
      (select count(*)::int from trades c where c.copied_from_post_id = p.id) as copy_count,
      ${viewer ? sql`exists(select 1 from likes l where l.post_id = p.id and l.user_id = ${viewer})` : sql`false`} as liked,
      ${viewer ? sql`exists(select 1 from reposts r where r.post_id = p.id and r.user_id = ${viewer})` : sql`false`} as reposted,
      ${viewer ? sql`exists(select 1 from follows fo where fo.following_id = p.user_id and fo.follower_id = ${viewer})` : sql`false`} as following_author,
      ${
        q.tab === "following" && viewer
          ? sql`(select u2.username from reposts r2 join follows f2 on f2.following_id = r2.user_id
                 join users u2 on u2.id = r2.user_id
                 where r2.post_id = p.id and f2.follower_id = ${viewer} and r2.user_id <> p.user_id
                 order by r2.created_at desc limit 1)`
          : sql`null::text`
      } as reposted_by
    from posts p
    join users u on u.id = p.user_id
    left join theses t on t.post_id = p.id
    left join lateral (select * from trades x where x.post_id = p.id order by x.opened_at desc limit 1) tr on true
    left join lateral (select * from predictions y where y.post_id = p.id order by y.created_at desc limit 1) pr on true
    where ${q.includeHidden ? sql`true` : sql`p.status = 'active' and not u.is_suspended`}
      ${q.postIds ? sql`and p.id = any(${q.postIds}::uuid[])` : sql``}
      ${q.authorId ? sql`and p.user_id = ${q.authorId}` : sql``}
      ${q.marketType ? sql`and p.market_type = ${q.marketType}` : sql``}
      ${q.marketId ? sql`and p.market_id = ${q.marketId}` : sql``}
      ${f.market ? sql`and p.market_type = ${f.market}` : sql``}
      ${f.dir ? sql`and ${dirExpr} = ${f.dir}` : sql``}
      ${f.state === "open" ? sql`and ${openExpr}` : f.state === "closed" ? sql`and not ${openExpr}` : sql``}
      ${followingClause}
      ${q.tab === "best" ? sql`and p.created_at > now() - interval '14 days'` : sql``}
      ${cursorTs && cursorId ? sql`and (p.created_at, p.id) < (${cursorTs}::timestamptz, ${cursorId}::uuid)` : sql``}
    ${order}
    limit ${limit + 1} ${sortMode === "new" ? sql`` : sql`offset ${offset}`}
  `;

  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit);
  const posts: FeedPost[] = page.map((r) => ({
    id: r.id,
    content: r.content,
    post_type: r.post_type,
    market_type: r.market_type,
    market_id: r.market_id,
    media_url: r.media_url,
    status: r.status,
    like_count: r.like_count,
    repost_count: r.repost_count,
    comment_count: r.comment_count,
    view_count: r.view_count,
    copy_count: r.copy_count,
    created_at: new Date(r.created_at).toISOString(),
    author: r.author,
    thesis: r.thesis,
    trade: r.trade,
    prediction: r.prediction,
    viewer: { liked: r.liked, reposted: r.reposted, following_author: r.following_author },
    reposted_by: r.reposted_by,
  }));
  let nextCursor: string | null = null;
  if (hasMore) {
    if (sortMode === "new") {
      const last = page[page.length - 1];
      nextCursor = `${new Date(last.created_at).toISOString()}|${last.id}`;
    } else nextCursor = String(offset + limit);
  }
  return { posts, nextCursor };
}

type RawRow = {
  id: string;
  content: string;
  post_type: FeedPost["post_type"];
  market_type: FeedPost["market_type"];
  market_id: string | null;
  media_url: string | null;
  status: string;
  like_count: number;
  repost_count: number;
  comment_count: number;
  view_count: number;
  copy_count: number;
  created_at: Date;
  author: FeedPost["author"];
  thesis: FeedPost["thesis"];
  trade: FeedPost["trade"];
  prediction: FeedPost["prediction"];
  liked: boolean;
  reposted: boolean;
  following_author: boolean;
  reposted_by: string | null;
};

export async function notify(userId: string, actorId: string | null, type: string, referenceId: string | null) {
  if (actorId && actorId === userId) return;
  await sql`insert into notifications (user_id, actor_id, type, reference_id) values (${userId}, ${actorId}, ${type}, ${referenceId})`;
}
