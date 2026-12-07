"use client";
import { useParams } from "next/navigation";
import { useMemo, useState } from "react";
import useSWR from "swr";
import { Clock, ExternalLink, Share, Users, Vote } from "lucide-react";
import { ProbabilityChart } from "@/components/chart";
import { Feed } from "@/components/feed";
import { RiftMeter, ProbRing } from "@/components/post";
import { PageHeader } from "@/components/shell";
import { useSheets } from "@/components/providers";
import { Button, Chip, Empty, ErrorState, Segmented, Skeleton, Tabs, cx, useToast } from "@/components/ui";
import { compact, fmtUsd } from "@/lib/format";
import type { PredictionEvent, PredictionMarket, ProbabilityPoint } from "@/lib/world/types";

const RANGES = ["1D", "1W", "1M", "All"] as const;
type Range = (typeof RANGES)[number];

export default function PredictionPage() {
  const { ticker: raw } = useParams<{ ticker: string }>();
  const ticker = decodeURIComponent(raw);
  const { data, error, mutate } = useSWR<{ configured: boolean; market?: PredictionMarket; event?: PredictionEvent | null; rift?: { yes: number; no: number; callouts: number } }>(
    `/api/predictions/${encodeURIComponent(ticker)}`,
    { refreshInterval: 15_000 },
  );
  const [range, setRange] = useState<Range>("1W");
  const { data: hist } = useSWR<{ points: ProbabilityPoint[] }>(data?.configured ? `/api/predictions/${encodeURIComponent(ticker)}/history?range=${range}` : null);
  const [tab, setTab] = useState<"callouts" | "rules">("callouts");
  const { openPredict } = useSheets();
  const toast = useToast();
  const feedQuery = useMemo(() => new URLSearchParams({ marketType: "prediction", marketId: ticker, sort: "new" }).toString(), [ticker]);

  if (error) return (<><PageHeader title="Prediction" back /><ErrorState message={(error as Error).message} onRetry={() => void mutate()} /></>);
  if (data && !data.configured)
    return (
      <>
        <PageHeader title="Prediction" back />
        <Empty icon={<Vote className="size-5" />} title="Prediction markets are coming online" body="This market will load as soon as RIFT's World API access is enabled." />
      </>
    );
  const m = data?.market;
  const yes = m?.yesPrice ?? null;
  const siblings = data?.event?.markets.filter((x) => x.ticker !== ticker && x.status === "open").slice(0, 6) ?? [];
  const open = m?.status === "open";

  return (
    <>
      <PageHeader
        title={m?.eventTitle || "Prediction"}
        back
        right={
          <button
            className="rounded-full p-2 hover:bg-surface-2"
            aria-label="Share"
            onClick={() => {
              void navigator.clipboard.writeText(location.href);
              toast({ tone: "success", text: "Link copied" });
            }}
          >
            <Share className="size-5" />
          </button>
        }
      />
      {!m ? (
        <div className="space-y-3 p-4"><Skeleton className="h-24" /><Skeleton className="h-56" /></div>
      ) : (
        <>
          <div className="flex items-start gap-4 px-4 pt-4">
            {m.imageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={m.imageUrl} alt="" className="size-14 rounded-2xl object-cover" />
            ) : (
              <div className="size-14 rounded-2xl bg-surface-3" />
            )}
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2 text-[12px] text-faint">
                {m.category && <span className="capitalize">{m.category}</span>}
                <StatusChip m={m} />
              </div>
              <h1 className="mt-1 text-xl font-bold leading-snug">{m.title}</h1>
              {m.subtitle && <p className="mt-1 text-[13px] text-muted">{m.subtitle}</p>}
            </div>
            <ProbRing value={yes} tone={(yes ?? 0.5) >= 0.5 ? "bull" : "bear"} size={64} />
          </div>

          <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 px-4 text-[13px] text-muted">
            <span><span className="num font-semibold text-text">${compact(m.volume ?? 0)}</span> volume</span>
            {m.uniqueTraders != null && <span className="flex items-center gap-1"><Users className="size-3.5" /><span className="num">{compact(m.uniqueTraders)}</span> traders</span>}
            <span className="flex items-center gap-1"><Clock className="size-3.5" />{open ? "Closes" : "Closed"} {new Date(m.closeTime * 1000).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}</span>
          </div>

          <div className="mt-4 px-2">
            <div className="flex justify-end px-2 pb-2">
              <Segmented size="sm" value={range} onChange={setRange} items={RANGES.map((r) => ({ value: r, label: r }))} />
            </div>
            {hist?.points.length ? <ProbabilityChart points={hist.points} height={220} /> : <Skeleton className="mx-2 h-[220px]" />}
          </div>

          <div className="grid grid-cols-2 gap-3 px-4 pt-4">
            <Outcome label={m.yesLabel || "Yes"} price={m.yesAsk ?? yes} tone="bull" />
            <Outcome label={m.noLabel || "No"} price={m.noAsk ?? (yes != null ? 1 - yes : null)} tone="bear" />
          </div>

          {data?.rift && (
            <div className="mx-4 mt-4 rounded-2xl border border-line-soft bg-surface p-4">
              <div className="mb-2 flex items-center justify-between text-[13px]">
                <span className="font-semibold">How RIFT is calling it</span>
                <span className="text-faint">{data.rift.callouts} callouts</span>
              </div>
              <RiftMeter long={data.rift.yes} short={data.rift.no} labels={["Yes", "No"]} />
              {yes != null && data.rift.yes + data.rift.no > 0 && (
                <p className="mt-2 text-[12px] text-faint">
                  RIFT says <b className="num text-text">{Math.round((data.rift.yes / (data.rift.yes + data.rift.no)) * 100)}%</b> yes vs. the market’s <b className="num text-text">{Math.round(yes * 100)}%</b>.
                </p>
              )}
            </div>
          )}

          {siblings.length > 0 && (
            <div className="mt-4 px-4">
              <div className="mb-2 text-[13px] font-semibold text-muted">Other outcomes in this event</div>
              <div className="scrollbar-none -mx-4 flex gap-2 overflow-x-auto px-4">
                {siblings.map((s) => (
                  <a key={s.ticker} href={`/p/${encodeURIComponent(s.ticker)}`} className="shrink-0 rounded-2xl border border-line-soft bg-surface px-3 py-2 text-[13px] hover:border-line">
                    <span className="font-semibold">{s.yesLabel || s.title}</span> <span className="num ml-1 text-bull">{s.yesPrice != null ? `${Math.round(s.yesPrice * 100)}%` : "—"}</span>
                  </a>
                ))}
              </div>
            </div>
          )}

          <Tabs className="mt-4" value={tab} onChange={setTab} items={[{ value: "callouts", label: "Callouts" }, { value: "rules", label: "Rules" }]} />
          {tab === "callouts" ? (
            <Feed key={feedQuery} query={feedQuery} empty={<Empty title="No calls on this market yet" body="Take a side and explain why." />} />
          ) : (
            <div className="space-y-4 p-4 text-[14px] leading-relaxed text-muted">
              {m.rules.length ? m.rules.map((r, i) => <p key={i}>{r}</p>) : <p>Rules are not available for this market.</p>}
              {m.settlementSources.length > 0 && (
                <div>
                  <div className="mb-1 font-semibold text-text">Settlement sources</div>
                  {m.settlementSources.map((s) =>
                    s.url ? (
                      <a key={s.name} href={s.url} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-rift hover:underline">{s.name} <ExternalLink className="size-3" /></a>
                    ) : (
                      <div key={s.name}>{s.name}</div>
                    ),
                  )}
                </div>
              )}
              <p className="text-[12px] text-faint">Markets are operated and resolved by World. RIFT shows provider-confirmed results only.</p>
            </div>
          )}
          <div className="h-24" />

          {open && (
            <div className="safe-bottom fixed inset-x-0 bottom-0 z-30 border-t border-line-soft bg-bg/90 p-3 backdrop-blur-xl md:sticky md:bottom-0">
              <div className="mx-auto flex max-w-[640px] gap-3">
                <Button variant="bull" size="lg" className="flex-1" onClick={() => openPredict({ ticker: m.ticker, outcome: "yes" })}>
                  Yes <span className="num opacity-80">{m.yesAsk != null ? `${Math.round(m.yesAsk * 100)}¢` : ""}</span>
                </Button>
                <Button variant="bear" size="lg" className="flex-1" onClick={() => openPredict({ ticker: m.ticker, outcome: "no" })}>
                  No <span className="num opacity-80">{m.noAsk != null ? `${Math.round(m.noAsk * 100)}¢` : ""}</span>
                </Button>
              </div>
            </div>
          )}
        </>
      )}
    </>
  );
}

function StatusChip({ m }: { m: PredictionMarket }) {
  if (m.status === "resolved") return <Chip tone={m.result === "yes" ? "bull" : "bear"}>Resolved {m.result?.toUpperCase()}</Chip>;
  if (m.status === "cancelled") return <Chip tone="warn">Cancelled</Chip>;
  if (m.status === "closed") return <Chip>Awaiting resolution</Chip>;
  if (m.status === "upcoming") return <Chip>Upcoming</Chip>;
  return <Chip tone="rift">Live</Chip>;
}

function Outcome({ label, price, tone }: { label: string; price: number | null; tone: "bull" | "bear" }) {
  return (
    <div className={cx("rounded-2xl border p-3", tone === "bull" ? "border-bull/25 bg-bull-soft" : "border-bear/25 bg-bear-soft")}>
      <div className="truncate text-[13px] font-semibold">{label}</div>
      <div className={cx("num mt-1 text-2xl font-bold", tone === "bull" ? "text-bull" : "text-bear")}>{price != null ? `${Math.round(price * 100)}¢` : "—"}</div>
      <div className="text-[11px] text-faint">{price != null && price > 0 ? `pays ${fmtUsd(1 / price, { decimals: 2 })} per $1 if right` : "no quote"}</div>
    </div>
  );
}
