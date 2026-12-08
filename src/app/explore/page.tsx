"use client";
import Link from "next/link";
import { useMemo, useState, useSyncExternalStore } from "react";
import useSWR from "swr";
import { Search } from "lucide-react";
import { PageHeader } from "@/components/shell";
import { PerpRow, EventCard } from "@/components/markets";
import { FollowButton } from "@/components/follow";
import { Avatar, Empty, ErrorState, Segmented, Skeleton, Tabs, Verified, cx, inputCls } from "@/components/ui";
import { useMarks, usePerpMarkets } from "@/lib/client/hooks";
import { fmtUsd, pnlColor } from "@/lib/format";
import type { PredictionEvent } from "@/lib/predictions/types";

const subscribeHash = (cb: () => void) => {
  window.addEventListener("hashchange", cb);
  return () => window.removeEventListener("hashchange", cb);
};

type Cat = "all" | "crypto" | "stocks" | "commodities" | "fx" | "watch";

export default function ExplorePage() {
  const [tab, setTab] = useState<"markets" | "traders">("markets");
  // /explore#predictions (e.g. from the deposit sheet) opens straight on predictions.
  const fromHash = useSyncExternalStore(subscribeHash, () => (window.location.hash === "#predictions" ? "predictions" : null), () => null);
  const [picked, setKind] = useState<"perps" | "predictions" | null>(null);
  const kind = picked ?? fromHash ?? "perps";
  return (
    <>
      <PageHeader title="Explore" />
      <Tabs value={tab} onChange={setTab} items={[{ value: "markets", label: "Markets" }, { value: "traders", label: "Traders" }]} />
      {tab === "markets" ? (
        <>
          <div className="px-4 pt-3">
            <Segmented value={kind} onChange={setKind} items={[{ value: "perps", label: "Perpetuals" }, { value: "predictions", label: "Predictions" }]} />
          </div>
          {kind === "perps" ? <Perps /> : <Predictions />}
        </>
      ) : (
        <Traders />
      )}
    </>
  );
}

function Perps() {
  const { markets, loading, error } = usePerpMarkets();
  const marks = useMarks();
  const [cat, setCat] = useState<Cat>("all");
  const [q, setQ] = useState("");
  const watch = typeof window !== "undefined" ? (localStorage.getItem("rift:watch") || "").split(",") : [];
  const list = useMemo(
    () =>
      markets.filter(
        (m) =>
          (cat === "all" || (cat === "watch" ? watch.includes(m.symbol) : m.category === cat)) &&
          (!q || m.symbol.toLowerCase().includes(q.toLowerCase()) || m.name.toLowerCase().includes(q.toLowerCase())),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [markets, cat, q],
  );
  if (error) return <ErrorState message={(error as Error).message} />;
  return (
    <>
      <div className="space-y-3 px-4 py-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-faint" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search markets" className={cx(inputCls, "pl-10")} />
        </div>
        <div className="scrollbar-none -mx-4 flex gap-2 overflow-x-auto px-4">
          {(["all", "watch", "crypto", "stocks", "commodities", "fx"] as Cat[]).map((c) => (
            <button key={c} onClick={() => setCat(c)} className={cx("shrink-0 rounded-full px-3.5 py-1.5 text-[13px] font-semibold capitalize", cat === c ? "bg-text text-bg" : "bg-surface-2 text-muted")}>
              {c === "watch" ? "★ Watchlist" : c === "fx" ? "FX" : c}
            </button>
          ))}
        </div>
      </div>
      {loading ? (
        <div className="space-y-2 px-4">{Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-14" />)}</div>
      ) : list.length ? (
        list.map((m) => <PerpRow key={m.symbol} m={m} mark={marks[m.symbol]} />)
      ) : (
        <Empty title={cat === "watch" ? "Your watchlist is empty" : "No markets match"} body={cat === "watch" ? "Star a market from its page to pin it here." : undefined} />
      )}
    </>
  );
}

function Predictions() {
  const [category, setCategory] = useState("");
  const { data, error, isLoading } = useSWR<{ events: PredictionEvent[]; categories: string[] }>(
    `/api/predictions${category ? `?category=${encodeURIComponent(category)}` : ""}`,
    { refreshInterval: 30_000 },
  );
  if (error) return <ErrorState message={(error as Error).message} />;
  if (isLoading) return <div className="space-y-2 p-4">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-28" />)}</div>;
  return (
    <>
      <div className="scrollbar-none flex gap-2 overflow-x-auto px-4 py-3">
        {["", ...(data?.categories ?? [])].map((c) => (
          <button key={c || "all"} onClick={() => setCategory(c)} className={cx("shrink-0 rounded-full px-3.5 py-1.5 text-[13px] font-semibold capitalize", category === c ? "bg-text text-bg" : "bg-surface-2 text-muted")}>
            {c || "All"}
          </button>
        ))}
      </div>
      {data?.events.length ? data.events.map((e) => <EventCard key={e.ticker} e={e} />) : <Empty title="No open markets in this category" />}
    </>
  );
}

type TraderRow = { id: string; username: string; display_name: string | null; avatar_url: string | null; is_verified: boolean; bio: string | null; followers: number; callouts: number; realized_pnl: number; verified_trades: number; viewer_follows: boolean };

function Traders() {
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<"pnl" | "followers" | "callouts">("pnl");
  const { data, error, isLoading } = useSWR<{ traders: TraderRow[] }>(`/api/traders?sort=${sort}${q ? `&q=${encodeURIComponent(q)}` : ""}`);
  return (
    <>
      <div className="space-y-3 px-4 py-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-faint" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search traders" className={cx(inputCls, "pl-10")} />
        </div>
        <Segmented size="sm" value={sort} onChange={setSort} items={[{ value: "pnl", label: "Verified PnL" }, { value: "followers", label: "Followers" }, { value: "callouts", label: "Callouts" }]} />
      </div>
      {error && <ErrorState message={(error as Error).message} />}
      {isLoading && <div className="space-y-2 px-4">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-14" />)}</div>}
      {data && !data.traders.length && <Empty title="No traders found" />}
      {data?.traders.map((t) => (
        <Link key={t.id} href={`/u/${t.username}`} className="flex items-center gap-3 px-4 py-3 hover:bg-surface/60">
          <Avatar src={t.avatar_url} name={t.username} size={44} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1">
              <span className="truncate font-bold">{t.display_name || t.username}</span>
              {t.is_verified && <Verified />}
            </div>
            <div className="text-[12px] text-faint">
              {t.followers} followers · {t.callouts} callouts ·{" "}
              {t.verified_trades ? <span className={cx("num font-semibold", pnlColor(t.realized_pnl))}>{fmtUsd(t.realized_pnl, { sign: true, compact: true })}</span> : "no verified trades"}
            </div>
          </div>
          <FollowButton username={t.username} following={t.viewer_follows} />
        </Link>
      ))}
    </>
  );
}
