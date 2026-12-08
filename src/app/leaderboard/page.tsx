"use client";
import Link from "next/link";
import { useState } from "react";
import useSWR from "swr";
import { Info, Trophy } from "lucide-react";
import { PageHeader } from "@/components/shell";
import { FollowButton } from "@/components/follow";
import { useAuth } from "@/components/providers";
import { Avatar, Empty, ErrorState, MarketIcon, Segmented, Skeleton, Verified, cx } from "@/components/ui";
import { fmtPct, fmtUsd, pnlColor } from "@/lib/format";
import type { LeaderRow } from "@/lib/server/stats-types";

type Window = "24h" | "7d" | "30d" | "all";
type Metric = "pnl" | "roi" | "winrate" | "predictions";
const METRIC_COPY: Record<Metric, string> = {
  pnl: "Realized PnL (after fees and funding) from positions RIFT verified on Phoenix and that closed in this window.",
  roi: "Realized PnL divided by collateral committed, for closed verified positions in this window.",
  winrate: "Share of closed verified positions that finished in profit.",
  predictions: "Share of prediction calls that resolved in the caller's favor. Results come from each market's resolution source, via Jupiter.",
};

export default function LeaderboardPage() {
  const [win, setWin] = useState<Window>("7d");
  const [metric, setMetric] = useState<Metric>("pnl");
  const { me } = useAuth();
  const { data, error, isLoading, mutate } = useSWR<{ rows: (LeaderRow & { prediction_calls: number })[] }>(`/api/leaderboard?window=${win}&metric=${metric}`);
  const mine = data?.rows.find((r) => r.user_id === me?.id);
  const value = (r: LeaderRow) =>
    metric === "pnl" ? fmtUsd(r.realized_pnl, { sign: true }) : metric === "roi" ? fmtPct(r.return_on_collateral, { sign: true }) : metric === "winrate" ? fmtPct(r.win_rate) : fmtPct(r.prediction_accuracy);
  const tone = (r: LeaderRow) => (metric === "pnl" ? pnlColor(r.realized_pnl) : metric === "roi" ? pnlColor(r.return_on_collateral) : "text-text");

  return (
    <>
      <PageHeader title="Leaderboard" />
      <div className="space-y-3 px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Segmented size="sm" value={win} onChange={setWin} items={[{ value: "24h", label: "24H" }, { value: "7d", label: "7D" }, { value: "30d", label: "30D" }, { value: "all", label: "All" }]} />
          <select value={metric} onChange={(e) => setMetric(e.target.value as Metric)} className="rounded-full border border-line bg-surface px-3 py-1.5 text-[13px] font-semibold outline-none">
            <option value="pnl">Realized PnL</option>
            <option value="roi">Return on capital</option>
            <option value="winrate">Win rate</option>
            <option value="predictions">Prediction accuracy</option>
          </select>
        </div>
        <p className="flex gap-2 rounded-2xl border border-line-soft bg-surface p-3 text-[12px] leading-relaxed text-muted">
          <Info className="mt-0.5 size-3.5 shrink-0 text-rift" /> {METRIC_COPY[metric]} Self-reported numbers never count.
        </p>
      </div>

      {me && (
        <div className="mx-4 mb-2 flex items-center gap-3 rounded-2xl border border-rift/25 bg-rift-soft p-3">
          <Avatar src={me.avatar_url} name={me.username} size={36} />
          <div className="flex-1">
            <div className="font-semibold">{me.username}</div>
            <div className="text-[12px] text-muted">Your rank <span className="num font-bold text-text">{mine ? `#${mine.rank}` : "—"}</span></div>
          </div>
          <div className={cx("num font-bold", mine ? tone(mine) : "text-faint")}>{mine ? value(mine) : "No activity"}</div>
        </div>
      )}

      {error && <ErrorState message={(error as Error).message} onRetry={() => void mutate()} />}
      {isLoading && <div className="space-y-2 px-4">{Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-16" />)}</div>}
      {data && !data.rows.length && (
        <Empty icon={<Trophy className="size-5" />} title="The board is wide open" body="No verified results in this window yet. Close a verified trade to claim the top spot." />
      )}
      {data?.rows.map((r) => (
        <Link key={r.user_id} href={`/u/${r.username}`} className="flex items-center gap-3 px-4 py-3 hover:bg-surface/60">
          <span className={cx("num w-6 text-center text-sm font-bold", r.rank === 1 ? "text-warn" : r.rank <= 3 ? "text-text" : "text-faint")}>{r.rank}</span>
          <Avatar src={r.avatar_url} name={r.username} size={44} ring={r.rank === 1 ? "rift" : null} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1">
              <span className="truncate font-bold">{r.display_name || r.username}</span>
              {r.is_verified && <Verified />}
            </div>
            <div className="mt-1 flex items-center gap-1">
              {metric === "predictions" ? (
                <span className="text-[12px] text-faint">{r.prediction_calls} resolved calls</span>
              ) : (
                <>
                  {r.markets.slice(0, 3).map((s) => (
                    <MarketIcon key={s} symbol={s} size={18} />
                  ))}
                  <span className="text-[12px] text-faint">{r.closed_trades} trades</span>
                </>
              )}
            </div>
          </div>
          <div className="flex flex-col items-end gap-1.5">
            <span className={cx("num font-bold", tone(r))}>{value(r)}</span>
            <FollowButton username={r.username} following={r.viewer_follows} />
          </div>
        </Link>
      ))}
    </>
  );
}
