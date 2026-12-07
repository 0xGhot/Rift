"use client";
import Link from "next/link";
import { useSheets } from "./providers";
import { MarketIcon, Chip, cx } from "./ui";
import { compact, fmtPct, fmtPrice, pnlColor } from "@/lib/format";
import type { PerpMarket } from "@/lib/phoenix/types";
import type { PredictionEvent } from "@/lib/world/types";

export function PerpRow({ m, mark }: { m: PerpMarket; mark?: number }) {
  const ch = m.change24h ?? 0;
  const w = Math.min(100, Math.abs(ch) * 1000); // 10% move fills the bar
  return (
    <Link href={`/m/${m.symbol}`} className="flex items-center gap-3 px-4 py-3 transition hover:bg-surface/60">
      <MarketIcon src={m.logoUri} symbol={m.symbol} size={42} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="font-bold">{m.symbol}</span>
          <Chip>{m.maxLeverage}x</Chip>
        </div>
        <div className="truncate text-[13px] text-faint">
          {m.name} · <span className="num">${compact(m.volume24hUsd ?? 0)}</span> vol
        </div>
      </div>
      <div className="w-[118px] text-right">
        <div className="num font-semibold">{fmtPrice(mark ?? m.markPrice)}</div>
        <div className="mt-1 flex items-center justify-end gap-2">
          <div className="h-1 w-10 overflow-hidden rounded-full bg-surface-3">
            <div className={cx("h-full rounded-full", ch >= 0 ? "ml-auto bg-bull" : "bg-bear")} style={{ width: `${w}%` }} />
          </div>
          <span className={cx("num text-[12px] font-semibold", pnlColor(m.change24h))}>{fmtPct(m.change24h, { sign: true })}</span>
        </div>
      </div>
    </Link>
  );
}

export function EventCard({ e }: { e: PredictionEvent }) {
  const { openPredict } = useSheets();
  const markets = e.markets.filter((m) => m.status === "open" || m.status === "closed").slice(0, 4);
  const binary = e.markets.length === 1;
  return (
    <div className="border-b border-line-soft px-4 py-4">
      <Link href={`/p/${encodeURIComponent(e.markets[0]?.ticker ?? "")}`} className="flex items-start gap-3">
        {e.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={e.imageUrl} alt="" className="size-11 rounded-xl object-cover" />
        ) : (
          <div className="size-11 rounded-xl bg-surface-3" />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-[12px] text-faint">
            {e.category && <span className="capitalize">{e.category}</span>}
            {e.volume != null && <span className="num">· ${compact(e.volume)} vol</span>}
          </div>
          <div className="font-semibold leading-snug">{e.title}</div>
        </div>
        {binary && markets[0]?.yesPrice != null && <span className="num text-xl font-bold text-bull">{Math.round(markets[0].yesPrice * 100)}%</span>}
      </Link>
      <div className="mt-3 space-y-2">
        {markets.map((m) => (
          <div key={m.ticker} className="flex items-center gap-2">
            <Link href={`/p/${encodeURIComponent(m.ticker)}`} className="relative h-9 flex-1 overflow-hidden rounded-xl bg-surface-2">
              <div className="absolute inset-y-0 left-0 bg-rift-soft" style={{ width: `${(m.yesPrice ?? 0) * 100}%` }} />
              <div className="relative flex h-full items-center justify-between px-3 text-[13px]">
                <span className="truncate font-semibold">{binary ? m.yesLabel || "Yes" : m.yesLabel || m.title}</span>
                <span className="num font-bold">{m.yesPrice != null ? `${Math.round(m.yesPrice * 100)}%` : "—"}</span>
              </div>
            </Link>
            {m.status === "open" && (
              <>
                <button onClick={() => openPredict({ ticker: m.ticker, outcome: "yes" })} className="h-9 rounded-xl bg-bull-soft px-3 text-[13px] font-bold text-bull hover:bg-bull/20">
                  Yes
                </button>
                <button onClick={() => openPredict({ ticker: m.ticker, outcome: "no" })} className="h-9 rounded-xl bg-bear-soft px-3 text-[13px] font-bold text-bear hover:bg-bear/20">
                  No
                </button>
              </>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
