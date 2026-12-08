"use client";
import { useParams } from "next/navigation";
import Link from "next/link";
import { useMemo, useState } from "react";
import useSWR from "swr";
import { ArrowUpRight, Bell, CandlestickChart, ChevronLeft, Layers, LineChart, Maximize2, Share, Star } from "lucide-react";
import { PriceChart, type Level, type Pin } from "@/components/chart";
import { Feed } from "@/components/feed";
import { RiftMeter } from "@/components/post";
import { useSheets } from "@/components/providers";
import { Avatar, Button, Chip, Empty, ErrorState, MarketIcon, Segmented, Skeleton, Sheet, Tabs, cx, useToast } from "@/components/ui";
import { useMarks } from "@/lib/client/hooks";
import { compact, estPnl, fmtPct, fmtPrice, fmtUsd, pnlColor, solscanTx, timeAgo } from "@/lib/format";
import type { Candle, PerpMarket } from "@/lib/phoenix/types";

const RANGES = ["4H", "1D", "1W", "1Y", "All"] as const;
type Range = (typeof RANGES)[number];

type Activity = {
  levels: Level[];
  pins: Pin[];
  positions: {
    id: string;
    direction: "long" | "short";
    leverage: number | null;
    position_size: number | null;
    entry_price: number | null;
    exit_price: number | null;
    realized_pnl: number | null;
    size_base: number | null;
    status: string;
    opened_at: string;
    post_id: string | null;
    execution_id: string;
    author: { username: string; avatar_url: string | null; is_verified: boolean };
  }[];
};

export default function MarketPage() {
  const { symbol: raw } = useParams<{ symbol: string }>();
  const symbol = decodeURIComponent(raw).toUpperCase();
  const { data, error, mutate } = useSWR<{ market: PerpMarket; rift: { long: number; short: number; callouts: number; traders: number } }>(`/api/markets/perps/${symbol}`, {
    refreshInterval: 15_000,
  });
  const marks = useMarks();
  const m = data?.market;
  const mark = marks[symbol] ?? m?.markPrice ?? null;
  const [range, setRange] = useState<Range>("1D");
  const [mode, setMode] = useState<"area" | "candles">("area");
  const [overlay, setOverlay] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [alertOpen, setAlertOpen] = useState(false);
  const { data: cdata, error: cerr } = useSWR<{ candles: Candle[] }>(`/api/markets/perps/${symbol}/candles?range=${range}`, { refreshInterval: 30_000 });
  const { data: act } = useSWR<Activity>(`/api/markets/perps/${symbol}/activity`, { refreshInterval: 30_000 });
  const [tab, setTab] = useState<"callouts" | "positions" | "about">("callouts");
  const [state, setState] = useState<"open" | "closed">("open");
  const [sort, setSort] = useState<"foryou" | "new" | "liked" | "viewed" | "performance">("foryou");
  const { openTrade } = useSheets();
  const toast = useToast();
  const [starred, setStarred] = useState(() => typeof window !== "undefined" && (localStorage.getItem("rift:watch") || "").split(",").includes(symbol));

  const feedQuery = useMemo(() => new URLSearchParams({ marketType: "perp", marketId: symbol, state, sort }).toString(), [symbol, state, sort]);
  const levels = useMemo(() => act?.levels ?? [], [act]);
  const pins = useMemo(() => act?.pins ?? [], [act]);

  if (error) return <ErrorState message={(error as Error).message} onRetry={() => void mutate()} />;

  const toggleStar = () => {
    const list = new Set((localStorage.getItem("rift:watch") || "").split(",").filter(Boolean));
    if (list.has(symbol)) list.delete(symbol);
    else list.add(symbol);
    localStorage.setItem("rift:watch", [...list].join(","));
    setStarred(list.has(symbol));
  };

  return (
    <div className="pb-28">
      <header className="sticky top-0 z-20 flex items-center gap-2 border-b border-line-soft bg-bg/85 px-3 py-2.5 backdrop-blur-xl">
        <Link href="/explore" className="rounded-full p-1.5 hover:bg-surface-2" aria-label="Back">
          <ChevronLeft className="size-5" />
        </Link>
        <MarketIcon src={m?.logoUri} symbol={symbol} size={28} />
        <span className="font-bold">{symbol}</span>
        {data && (
          <span className="text-[12px] text-faint">
            · {data.rift.callouts} play{data.rift.callouts === 1 ? "" : "s"}
          </span>
        )}
        <div className="ml-auto flex items-center">
          <button onClick={toggleStar} className="rounded-full p-2 hover:bg-surface-2" aria-label="Watchlist">
            <Star className={cx("size-5", starred ? "fill-warn text-warn" : "text-muted")} />
          </button>
          <button
            onClick={() => {
              void navigator.clipboard.writeText(location.href);
              toast({ tone: "info", text: "Market link copied" });
            }}
            className="rounded-full p-2 text-muted hover:bg-surface-2"
            aria-label="Share"
          >
            <Share className="size-5" />
          </button>
        </div>
      </header>

      <section className="px-4 pt-4">
        {m ? (
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <h1 className="text-xl font-bold">{m.name}</h1>
                <Chip>{m.maxLeverage}x</Chip>
                {m.afterHours && <Chip tone="warn">After hours</Chip>}
              </div>
              <div className="num mt-1 text-[32px] font-bold leading-none">{fmtPrice(mark)}</div>
              <div className={cx("num mt-1 text-sm font-semibold", pnlColor(m.change24h))}>{fmtPct(m.change24h, { sign: true })} 24h</div>
            </div>
          </div>
        ) : (
          <Skeleton className="h-24 w-full" />
        )}
        {m && (
          <div className="scrollbar-none -mx-4 mt-4 flex gap-5 overflow-x-auto px-4 text-[13px]">
            <Stat label="Funding 1h" value={m.fundingRate != null ? `${(m.fundingRate * 100).toFixed(4)}%` : "—"} tone={m.fundingRate} />
            <Stat label="Open interest" value={m.openInterestUsd != null ? `$${compact(m.openInterestUsd)}` : "—"} />
            <Stat label="24h volume" value={m.volume24hUsd != null ? `$${compact(m.volume24hUsd)}` : "—"} />
            <Stat label="Oracle" value={fmtPrice(m.oraclePrice)} />
          </div>
        )}
        {data && (
          <div className="mt-4 rounded-2xl border border-line-soft bg-surface p-3.5">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[13px] font-bold">The Rift</span>
              <span className="text-[11px] text-faint">{data.rift.traders} RIFT trader{data.rift.traders === 1 ? "" : "s"} positioned</span>
            </div>
            <RiftMeter long={data.rift.long} short={data.rift.short} />
          </div>
        )}
      </section>

      <section className="mt-3">
        <div className="relative">
          {cerr ? (
            <p className="px-4 py-16 text-center text-sm text-muted">Chart data unavailable right now.</p>
          ) : cdata ? (
            cdata.candles.length ? (
              <PriceChart candles={cdata.candles} levels={levels} pins={pins} mode={mode} overlay={overlay} height={expanded ? 460 : 290} />
            ) : (
              <p className="px-4 py-16 text-center text-sm text-muted">No trades in this window.</p>
            )
          ) : (
            <Skeleton className="mx-4 h-[290px]" />
          )}
        </div>
        <div className="flex items-center gap-1 px-3 pt-2">
          {RANGES.map((r) => (
            <button key={r} onClick={() => setRange(r)} className={cx("num rounded-lg px-2.5 py-1.5 text-[13px] font-semibold", range === r ? "bg-surface-3 text-text" : "text-faint hover:text-muted")}>
              {r}
            </button>
          ))}
          <div className="ml-auto flex items-center gap-0.5 text-muted">
            <IconBtn label="Price alert" onClick={() => setAlertOpen(true)}>
              <Bell className="size-[18px]" />
            </IconBtn>
            <IconBtn label="Toggle candles" active={mode === "candles"} onClick={() => setMode((x) => (x === "area" ? "candles" : "area"))}>
              {mode === "area" ? <CandlestickChart className="size-[18px]" /> : <LineChart className="size-[18px]" />}
            </IconBtn>
            <IconBtn label="RIFT overlay" active={overlay} onClick={() => setOverlay((x) => !x)}>
              <Layers className="size-[18px]" />
            </IconBtn>
            <IconBtn label="Expand chart" active={expanded} onClick={() => setExpanded((x) => !x)}>
              <Maximize2 className="size-[18px]" />
            </IconBtn>
          </div>
        </div>
        {overlay && levels.length > 0 && (
          <div className="scrollbar-none flex gap-2 overflow-x-auto px-4 pt-2">
            {levels.slice(0, 6).map((l, i) => (
              <span
                key={i}
                className={cx(
                  "num shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-semibold",
                  l.kind === "entry" ? "border-ice/40 text-ice" : l.kind === "tp" ? "border-bull/40 text-bull" : "border-bear/40 text-bear",
                )}
              >
                {l.kind === "entry" ? "Entry" : l.kind.toUpperCase()} · {l.traders} · {fmtPrice(l.price)}
              </span>
            ))}
          </div>
        )}
      </section>

      <Tabs
        className="mt-4"
        value={tab}
        onChange={setTab}
        items={[
          { value: "callouts", label: "Plays" },
          { value: "positions", label: "Positions" },
          { value: "about", label: "About" },
        ]}
      />

      {tab === "callouts" && (
        <>
          <div className="flex items-center justify-between px-4 py-3">
            <Segmented size="sm" value={state} onChange={setState} items={[{ value: "open", label: "Open" }, { value: "closed", label: "Closed" }]} />
            <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} className="rounded-full border border-line bg-surface px-3 py-1.5 text-[13px] font-semibold outline-none">
              <option value="foryou">For you</option>
              <option value="new">Newest</option>
              <option value="liked">Most liked</option>
              <option value="viewed">Most viewed</option>
              <option value="performance">Best-performing (verified)</option>
            </select>
          </div>
          <Feed
            key={feedQuery}
            query={feedQuery}
            empty={<Empty title={`No ${state} ${symbol} plays`} body="Share your read on this market." />}
          />
        </>
      )}

      {tab === "positions" && (
        <div className="divide-y divide-line-soft">
          {!act ? (
            <Skeleton className="m-4 h-24" />
          ) : act.positions.length === 0 ? (
            <Empty title="No shared positions yet" body="Verified positions shared in plays, plus your own, appear here." />
          ) : (
            act.positions.map((p) => {
              const pnl = p.status === "open" ? estPnl(p.direction, p.size_base, p.entry_price, mark) : p.realized_pnl;
              return (
                <div key={p.id} className="flex items-center gap-3 px-4 py-3">
                  <Avatar src={p.author.avatar_url} name={p.author.username} size={36} />
                  <div className="min-w-0 flex-1">
                    <Link href={`/u/${p.author.username}`} className="font-semibold hover:underline">
                      {p.author.username}
                    </Link>
                    <div className="mt-0.5 flex items-center gap-1.5 text-[12px]">
                      <Chip tone={p.direction === "long" ? "bull" : "bear"}>
                        {p.leverage ? `${Math.round(p.leverage)}x ` : ""}
                        {p.direction}
                      </Chip>
                      <span className="num text-faint">@ {fmtPrice(p.entry_price)}</span>
                      {p.post_id ? (
                        <Link href={`/post/${p.post_id}`} className="rounded-full p-0.5 text-rift hover:bg-surface-2" aria-label="Go to play">
                          <ArrowUpRight className="size-4" />
                        </Link>
                      ) : (
                        <a href={solscanTx(p.execution_id)} target="_blank" rel="noreferrer" className="rounded-full p-0.5 text-rift hover:bg-surface-2" aria-label="Go to transaction">
                          <ArrowUpRight className="size-4" />
                        </a>
                      )}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="num text-sm font-semibold">{fmtUsd(p.position_size, { compact: true })}</div>
                    <div className={cx("num text-[13px] font-semibold", pnlColor(pnl))}>
                      {fmtUsd(pnl, { sign: true })}
                      {p.status === "open" && <span className="ml-1 text-[10px] text-faint">est.</span>}
                    </div>
                    <div className="text-[11px] text-faint">{p.status === "open" ? `opened ${timeAgo(p.opened_at)}` : p.status}</div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {tab === "about" && m && (
        <div className="space-y-4 px-4 py-4 text-[14px]">
          {m.description && <p className="leading-relaxed text-muted">{m.description}</p>}
          <div className="divide-y divide-line-soft rounded-2xl border border-line-soft">
            <AboutRow k="Symbol" v={`${m.symbol}-PERP`} />
            <AboutRow k="Underlying" v={m.name} />
            <AboutRow k="Category" v={m.category} />
            <AboutRow k="Max leverage" v={`${m.maxLeverage}x`} />
            <AboutRow k="Taker / maker fee" v={`${(m.takerFee * 100).toFixed(3)}% / ${(m.makerFee * 100).toFixed(3)}%`} />
            <AboutRow k="Funding interval" v={`${Math.round(m.fundingIntervalSeconds / 60)} min`} />
            <AboutRow k="Funding (8h / annualized)" v={m.fundingRate8h != null ? `${(m.fundingRate8h * 100).toFixed(4)}% / ${(m.fundingRateAnnual! * 100).toFixed(1)}%` : "—"} />
            <AboutRow k="Open interest" v={m.openInterestBase != null ? `${compact(m.openInterestBase)} ${m.symbol}` : "—"} />
            <AboutRow k="Margin" v={m.isolatedOnly ? "Isolated only" : "Cross & isolated"} />
            <AboutRow k="Protocol" v="Phoenix perpetuals on Solana" />
          </div>
          <a href="https://docs.phoenix.trade" target="_blank" rel="noreferrer" className="inline-block text-[13px] font-semibold text-rift">
            Phoenix protocol docs →
          </a>
        </div>
      )}

      <div className="safe-bottom fixed inset-x-0 bottom-0 z-30 border-t border-line-soft bg-bg/90 px-4 pt-3 backdrop-blur-xl md:left-[232px] xl:right-[330px]">
        <div className="mx-auto flex max-w-[608px] gap-3">
          <Button variant="bull" size="lg" className="flex-1" disabled={!m || m.status !== "active"} onClick={() => openTrade({ symbol, direction: "long" })}>
            Long
          </Button>
          <Button variant="bear" size="lg" className="flex-1" disabled={!m || m.status !== "active"} onClick={() => openTrade({ symbol, direction: "short" })}>
            Short
          </Button>
        </div>
      </div>

      <AlertSheet open={alertOpen} onClose={() => setAlertOpen(false)} symbol={symbol} mark={mark} />
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: number | null }) {
  return (
    <div className="shrink-0">
      <div className="text-faint">{label}</div>
      <div className={cx("num font-semibold", tone != null && pnlColor(tone))}>{value}</div>
    </div>
  );
}
function AboutRow({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex items-center justify-between px-4 py-3">
      <span className="text-muted">{k}</span>
      <span className="num font-semibold capitalize">{v}</span>
    </div>
  );
}
function IconBtn({ children, label, onClick, active }: { children: React.ReactNode; label: string; onClick: () => void; active?: boolean }) {
  return (
    <button onClick={onClick} aria-label={label} title={label} className={cx("rounded-lg p-2 transition hover:bg-surface-2", active ? "text-text" : "text-faint")}>
      {children}
    </button>
  );
}

/** Browser price alerts (local to this device). Fires a notification when the live mark crosses the level. */
function AlertSheet({ open, onClose, symbol, mark }: { open: boolean; onClose: () => void; symbol: string; mark: number | null }) {
  const toast = useToast();
  const [price, setPrice] = useState("");
  return (
    <Sheet open={open} onClose={onClose} title={`Price alert · ${symbol}`}>
      <div className="space-y-4 px-5 pb-6 pt-2">
        <p className="text-sm text-muted">
          Current mark <span className="num text-text">{fmtPrice(mark)}</span>. Alerts live on this device while RIFT is open.
        </p>
        <input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value.replace(/[^0-9.]/g, ""))} placeholder="Alert price" className="num w-full rounded-xl border border-line bg-surface-2 px-4 py-3 text-lg outline-none focus:border-rift/60" />
        <Button
          variant="primary"
          className="w-full"
          disabled={!Number(price) || !mark}
          onClick={async () => {
            if ("Notification" in window && Notification.permission === "default") await Notification.requestPermission();
            const alerts = JSON.parse(localStorage.getItem("rift:alerts") || "[]") as { symbol: string; price: number; above: boolean }[];
            alerts.push({ symbol, price: Number(price), above: Number(price) > (mark ?? 0) });
            localStorage.setItem("rift:alerts", JSON.stringify(alerts));
            window.dispatchEvent(new Event("rift:alerts"));
            toast({ tone: "success", text: `Alert set at ${fmtPrice(Number(price))}` });
            setPrice("");
            onClose();
          }}
        >
          Set alert
        </Button>
      </div>
    </Sheet>
  );
}
