"use client";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import useSWR from "swr";
import { useSolana } from "@/components/wallet";
import { ArrowDownToLine, ArrowUpFromLine, Copy, ExternalLink, Gift, Pencil, RotateCcw, UserPlus, Wallet, Zap } from "lucide-react";
import { PageHeader, useAccount } from "@/components/shell";
import { FundsSheet } from "@/components/funds";
import { ProtectionSheet } from "@/components/tpsl-sheet";
import { ProbRing } from "@/components/post";
import { useAuth, useSheets } from "@/components/providers";
import { Button, Chip, Empty, ErrorState, MarketIcon, Segmented, Skeleton, Tabs, cx, useToast } from "@/components/ui";
import { api } from "@/lib/client/api";
import { signAndSend, friendlyTxError, fromBase64, toBase64 } from "@/lib/client/tx";
import { useMarks } from "@/lib/client/hooks";
import { estPnl, fmtPct, fmtPrice, fmtUsd, pnlColor, solscanTx, timeAgo } from "@/lib/format";
import type { Trade } from "@/lib/types";
import { REWARDS } from "@/lib/rewards";
import type { SerializedIx } from "@/lib/phoenix/types";
import type { PredictionPosition } from "@/lib/predictions/types";

type TabKey = "overview" | "positions" | "history" | "rewards";
const TABS: TabKey[] = ["overview", "positions", "history", "rewards"];
type TradeRow = Trade & { post_id: string | null; copied_from_post_id: string | null };
type External = { positionId: string; marketSymbol: string; side: string; size: number; entry: number };

export default function PortfolioPage() {
  const { me, openConnect } = useAuth();
  const asked = useSearchParams().get("tab");
  const [tab, setTab] = useState<TabKey>(TABS.includes(asked as TabKey) ? (asked as TabKey) : "overview");
  if (!me)
    return (
      <>
        <PageHeader title="Portfolio" />
        <Empty icon={<Wallet className="size-5" />} title="Your portfolio lives here" body="Connect to see your positions, balances and rewards." action={<Button variant="primary" onClick={openConnect}>Connect wallet</Button>} />
      </>
    );
  return (
    <>
      <PageHeader title="Portfolio" />
      <Tabs
        value={tab}
        onChange={setTab}
        items={[
          { value: "overview", label: "Overview" },
          { value: "positions", label: "Positions" },
          { value: "history", label: "History" },
          { value: "rewards", label: "Rewards" },
        ]}
      />
      {tab === "overview" && <Overview onTab={setTab} />}
      {tab === "positions" && <OpenPositions />}
      {tab === "history" && <History />}
      {tab === "rewards" && <Rewards />}
    </>
  );
}

function Overview({ onTab }: { onTab: (t: TabKey) => void }) {
  const { data, error, isLoading } = useAccount();
  const [funds, setFunds] = useState(false);
  const { data: open } = useSWR<{ trades: TradeRow[] }>("/api/perps/positions?scope=open");
  const { data: hist } = useSWR<{ trades: TradeRow[] }>("/api/perps/positions?scope=history");
  const marks = useMarks();
  const acct = data?.account;
  const realized = (hist?.trades ?? []).reduce((s, t) => s + (t.realized_pnl ?? 0), 0);
  const wins = (hist?.trades ?? []).filter((t) => (t.realized_pnl ?? 0) > 0).length;
  const unreal = (open?.trades ?? []).reduce((s, t) => s + (estPnl(t.direction, t.size_base, t.entry_price, marks[t.market_id]) ?? 0), 0);
  if (error) return <ErrorState message={(error as Error).message} />;
  return (
    <div className="space-y-4 p-4">
      <div className="rounded-3xl border border-line bg-surface p-5">
        <div className="text-[13px] text-muted">Portfolio value</div>
        {isLoading ? <Skeleton className="mt-2 h-9 w-40" /> : <div className="num mt-1 text-[34px] font-bold leading-none">{fmtUsd(acct?.portfolioValue ?? 0)}</div>}
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
          <span className="text-muted">Collateral <span className="num font-semibold text-text">{fmtUsd(acct?.crossCollateral ?? 0)}</span></span>
          <span className="text-muted">Withdrawable <span className="num font-semibold text-text">{fmtUsd(acct?.withdrawable ?? 0)}</span></span>
          <span className="text-muted">Wallet USDC <span className="num font-semibold text-text">{fmtUsd(data?.walletUsdc ?? 0)}</span></span>
        </div>
        <div className="mt-4 flex gap-2">
          <Button variant="primary" onClick={() => setFunds(true)}><ArrowDownToLine className="size-4" /> Deposit</Button>
          <Button variant="outline" onClick={() => setFunds(true)} disabled={!acct?.registered}><ArrowUpFromLine className="size-4" /> Withdraw</Button>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Stat label="Unrealized PnL" value={fmtUsd(unreal, { sign: true })} tone={pnlColor(unreal)} />
        <Stat label="Realized PnL" value={fmtUsd(realized, { sign: true })} tone={pnlColor(realized)} />
        <Stat label="Open positions" value={String(open?.trades.length ?? "—")} onClick={() => onTab("positions")} />
        <Stat label="Win rate" value={hist?.trades.length ? fmtPct(wins / hist.trades.length) : "—"} onClick={() => onTab("history")} />
      </div>
      <p className="text-center text-[12px] text-faint">Held in your own Phoenix account. RIFT never takes custody.</p>
      <FundsSheet open={funds} onClose={() => setFunds(false)} />
    </div>
  );
}

function Stat({ label, value, tone, onClick }: { label: string; value: string; tone?: string; onClick?: () => void }) {
  return (
    <button onClick={onClick} disabled={!onClick} className="rounded-2xl border border-line-soft bg-surface p-4 text-left transition enabled:hover:border-line">
      <div className="text-[12px] text-faint">{label}</div>
      <div className={cx("num mt-1 text-lg font-bold", tone)}>{value}</div>
    </button>
  );
}

function OpenPositions() {
  const [kind, setKind] = useState<"perps" | "predictions">("perps");
  return (
    <>
      <div className="px-4 pt-3">
        <Segmented value={kind} onChange={setKind} items={[{ value: "perps", label: "Perpetuals" }, { value: "predictions", label: "Predictions" }]} />
      </div>
      {kind === "perps" ? <PerpPositions /> : <PredictionPositions />}
    </>
  );
}

function PerpPositions() {
  const { data, error, isLoading, mutate } = useSWR<{ trades: TradeRow[]; external: External[]; providerError: string | null }>("/api/perps/positions?scope=open", { refreshInterval: 15_000 });
  const marks = useMarks();
  const { connection, publicKey, signTransaction } = useSolana();
  const { openCompose } = useSheets();
  const { data: acctData } = useAccount();
  const liqs = acctData?.account?.liquidationPrices ?? {};
  const toast = useToast();
  const [closing, setClosing] = useState<string | null>(null);
  const [editing, setEditing] = useState<TradeRow | null>(null);

  async function close(t: TradeRow) {
    if (!publicKey || !signTransaction) return toast({ tone: "error", text: "Connect your wallet to close." });
    setClosing(t.id);
    try {
      const { instructions } = await api<{ instructions: SerializedIx[] }>("/api/perps/close", "POST", { tradeId: t.id });
      const signature = await signAndSend(connection, publicKey, signTransaction, instructions);
      await api("/api/perps/confirm", "POST", { kind: "close", signature, tradeId: t.id });
      toast({ tone: "success", text: `${t.market_id} position closed.`, href: solscanTx(signature) });
      await mutate();
    } catch (e) {
      toast({ tone: "error", text: friendlyTxError(e) });
    } finally {
      setClosing(null);
    }
  }

  if (error) return <ErrorState message={(error as Error).message} onRetry={() => void mutate()} />;
  if (isLoading) return <div className="space-y-3 p-4">{[0, 1].map((i) => <Skeleton key={i} className="h-36" />)}</div>;
  if (!data) return null;
  return (
    <div className="space-y-3 p-4">
      {data.providerError && <div className="rounded-2xl border border-line bg-surface p-3 text-[13px] text-warn">Phoenix is slow to respond. Positions may be a little stale.</div>}
      {!data.trades.length && !data.external.length && (
        <Empty title="No open positions" body="Open a trade or copy a play from the feed." action={<Link href="/explore"><Button variant="primary">Browse markets</Button></Link>} />
      )}
      {data.trades.map((t) => {
        const mark = marks[t.market_id];
        const pnl = estPnl(t.direction, t.size_base, t.entry_price, mark);
        const roe = pnl != null && t.collateral ? pnl / t.collateral : null;
        return (
          <div key={t.id} className="ticket overflow-hidden rounded-3xl border border-line bg-surface">
            <div className="flex items-center gap-3 p-4">
              <MarketIcon symbol={t.market_id} size={38} />
              <div className="flex-1">
                <div className="flex items-center gap-2">
                  <Link href={`/m/${t.market_id}`} className="font-bold hover:underline">{t.market_id}</Link>
                  <Chip tone={t.direction === "long" ? "bull" : "bear"}>{t.direction === "long" ? "Long" : "Short"} {t.leverage ?? ""}x</Chip>
                  {t.copied_from_post_id && <Chip tone="rift">Copied</Chip>}
                </div>
                <div className="text-[12px] text-faint">Opened {timeAgo(t.opened_at)}</div>
              </div>
              <div className="text-right">
                <div className={cx("num text-lg font-bold", pnlColor(pnl))}>{fmtUsd(pnl, { sign: true })}</div>
                <div className={cx("num text-[12px]", pnlColor(roe))}>{fmtPct(roe, { sign: true })}</div>
              </div>
            </div>
            <div className="grid grid-cols-4 gap-2 border-t border-dashed border-line px-4 py-3 text-[12px]">
              <Cell k="Size" v={fmtUsd(t.position_size, { compact: true })} />
              <Cell k="Entry" v={fmtPrice(t.entry_price)} />
              <Cell k="Mark" v={fmtPrice(mark)} />
              <Cell k="Liq." v={fmtPrice(liqs[t.market_id])} />
            </div>
            <button
              onClick={() => setEditing(t)}
              className="mx-4 mb-3 flex w-[calc(100%-2rem)] items-center gap-3 rounded-2xl bg-surface-2 px-3.5 py-2.5 text-left text-[13px] transition hover:bg-surface-3"
            >
              <span className="text-faint">TP</span>
              <span className={cx("num font-semibold", t.take_profit ? "text-bull" : "text-faint")}>{t.take_profit ? fmtPrice(t.take_profit) : "Off"}</span>
              <span className="text-faint">SL</span>
              <span className={cx("num font-semibold", t.stop_loss ? "text-bear" : "text-faint")}>{t.stop_loss ? fmtPrice(t.stop_loss) : "Off"}</span>
              <span className="ml-auto flex items-center gap-1 font-semibold text-rift">
                <Pencil className="size-3.5" /> Edit
              </span>
            </button>
            <div className="flex gap-2 px-4 pb-4">
              {!t.post_id && (
                <Button size="sm" variant="outline" className="flex-1" onClick={() => openCompose({ kind: "position", tradeId: t.id, symbol: t.market_id })}>
                  Share as play
                </Button>
              )}
              {t.post_id && (
                <Link href={`/post/${t.post_id}`} className="flex-1">
                  <Button size="sm" variant="outline" className="w-full">View play</Button>
                </Link>
              )}
              <Button size="sm" variant="danger" className="flex-1" loading={closing === t.id} onClick={() => void close(t)}>
                Close
              </Button>
            </div>
          </div>
        );
      })}
      <ProtectionSheet
        trade={editing}
        mark={editing ? marks[editing.market_id] : null}
        liquidation={editing ? liqs[editing.market_id] : null}
        onClose={() => setEditing(null)}
        onSaved={() => {
          setEditing(null);
          void mutate();
        }}
      />
      {data.external.length > 0 && (
        <div className="rounded-3xl border border-line-soft bg-surface p-4">
          <div className="text-sm font-semibold">Opened outside RIFT</div>
          <p className="mt-1 text-[12px] text-faint">Not verified on RIFT. Manage these on Phoenix.</p>
          <div className="mt-3 divide-y divide-line-soft">
            {data.external.map((p) => (
              <div key={p.positionId} className="flex items-center justify-between py-2 text-[13px]">
                <span className="font-semibold">{p.marketSymbol} <span className={p.side.toLowerCase().includes("bid") || p.side.toLowerCase() === "long" ? "text-bull" : "text-bear"}>{p.side}</span></span>
                <span className="num text-muted">{p.size} @ {fmtPrice(p.entry)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function Cell({ k, v }: { k: string; v: string }) {
  return (
    <div>
      <div className="text-faint">{k}</div>
      <div className="num mt-0.5 font-semibold">{v}</div>
    </div>
  );
}

type Participation = { id: string; provider_market_id: string; market_title: string | null; selected_outcome: "yes" | "no"; participation_amount: number | null; avg_price: number | null; tx_signature: string; status: string; resolved_outcome: string | null; created_at: string; post_id: string | null };

function PredictionPositions() {
  const { data, error, isLoading, mutate } = useSWR<{ positions: PredictionPosition[]; participations: Participation[] }>("/api/predictions/positions", { refreshInterval: 30_000 });
  const { openCompose, openPredict } = useSheets();
  const { signTransaction } = useSolana();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);

  /** Builds the sell or claim on the server, has the wallet sign it, then submits it for execution and on-chain verification. */
  async function act(p: PredictionPosition, action: "sell" | "claim") {
    if (!signTransaction) return toast({ tone: "error", text: "Connect your wallet first." });
    setBusy(`${action}:${p.positionPubkey}`);
    try {
      const built = await api<{ transaction: string; context?: Record<string, unknown> | null }>(`/api/predictions/${action}`, "POST", { positionPubkey: p.positionPubkey });
      const signed = await signTransaction(fromBase64(built.transaction));
      const { signature } = await api<{ signature: string }>(`/api/predictions/${action}`, "POST", {
        positionPubkey: p.positionPubkey,
        signedTransaction: toBase64(signed),
        ...(action === "sell" ? { context: built.context ?? null } : {}),
      });
      toast({ tone: "success", text: action === "sell" ? "Position sold" : `Claimed ${fmtUsd(p.payoutUsd)}`, href: solscanTx(signature), hrefLabel: "Tx" });
      void mutate();
    } catch (e) {
      toast({ tone: "error", text: friendlyTxError(e) });
    } finally {
      setBusy(null);
    }
  }

  if (error) return <ErrorState message={(error as Error).message} onRetry={() => void mutate()} />;
  if (isLoading) return <div className="space-y-3 p-4"><Skeleton className="h-24" /></div>;
  if (!data?.positions.length) return <Empty title="No prediction positions" body="Take a side on a prediction market from Explore." action={<Link href="/explore"><Button variant="primary">Explore predictions</Button></Link>} />;
  return (
    <div className="space-y-3 p-4">
      {data.positions.map((p) => {
        const part = data.participations.find((x) => x.provider_market_id === p.marketTicker && x.selected_outcome === p.outcome);
        const open = p.marketStatus === "open";
        const won = p.marketResult != null && p.marketResult === p.outcome;
        const lost = p.marketResult != null && !won;
        const filling = p.shares === 0 && p.openOrders > 0;
        return (
          <div key={p.positionPubkey} className="rounded-3xl border border-line bg-surface p-4">
            <div className="flex items-center gap-3">
              <ProbRing value={p.markPrice} tone={p.outcome === "yes" ? "bull" : "bear"} size={48} />
              <div className="min-w-0 flex-1">
                {p.eventTitle && <div className="truncate text-[12px] text-faint">{p.eventTitle}</div>}
                <Link href={`/p/${encodeURIComponent(p.marketTicker)}`} className="line-clamp-2 font-semibold hover:underline">{p.title}</Link>
                <div className="mt-0.5 text-[12px] text-faint">
                  <span className={p.outcome === "yes" ? "font-bold text-bull" : "font-bold text-bear"}>{p.outcome.toUpperCase()}</span> ·{" "}
                  {filling ? "Order filling…" : <><span className="num">{p.shares.toFixed(2)}</span> contracts @ <span className="num">{(p.avgPrice * 100).toFixed(1)}¢</span></>}
                </div>
              </div>
              <div className="text-right">
                {won || lost ? (
                  <Chip tone={won ? "bull" : "bear"}>{won ? (p.claimed ? `Paid ${fmtUsd(p.claimedUsd)}` : "Won") : "Lost"}</Chip>
                ) : (
                  <>
                    <div className="num font-bold">{fmtUsd(p.valueUsd ?? p.costUsd)}</div>
                    <div className={cx("num text-[12px]", pnlColor(p.pnlUsd))}>{p.pnlUsd != null ? fmtUsd(p.pnlUsd, { sign: true }) : open ? "" : "Awaiting result"}</div>
                  </>
                )}
              </div>
            </div>
            <div className="mt-3 flex gap-2">
              {part && !part.post_id ? (
                <Button size="sm" variant="outline" className="flex-1" onClick={() => openCompose({ kind: "prediction", predictionTicker: p.marketTicker, predictionOutcome: p.outcome, participationId: part.id })}>Share as play</Button>
              ) : part?.post_id ? (
                <Link href={`/post/${part.post_id}`} className="flex-1"><Button size="sm" variant="outline" className="w-full">View play</Button></Link>
              ) : null}
              {p.claimable ? (
                <Button size="sm" variant="bull" className="flex-1" loading={busy === `claim:${p.positionPubkey}`} disabled={Boolean(busy)} onClick={() => void act(p, "claim")}>
                  Claim {fmtUsd(p.payoutUsd)}
                </Button>
              ) : open && p.shares > 0 ? (
                <>
                  <Button size="sm" variant="outline" className="flex-1" loading={busy === `sell:${p.positionPubkey}`} disabled={Boolean(busy)} onClick={() => void act(p, "sell")}>
                    Sell{p.sellPrice != null ? ` @ ${(p.sellPrice * 100).toFixed(0)}¢` : ""}
                  </Button>
                  <Button size="sm" variant={p.outcome === "yes" ? "bull" : "bear"} className="flex-1" onClick={() => openPredict({ ticker: p.marketTicker, outcome: p.outcome })}>Add more</Button>
                </>
              ) : null}
            </div>
          </div>
        );
      })}
      <p className="text-[12px] text-faint">Held in your wallet via Jupiter. Winning contracts pay $1 each.</p>
    </div>
  );
}

function History() {
  const { data, error, isLoading } = useSWR<{ trades: TradeRow[] }>("/api/perps/positions?scope=history");
  if (error) return <ErrorState message={(error as Error).message} />;
  if (isLoading) return <div className="space-y-2 p-4">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-16" />)}</div>;
  if (!data?.trades.length) return <Empty title="No closed trades yet" body="Closed positions show up here with their PnL." />;
  return (
    <div className="divide-y divide-line-soft">
      {data.trades.map((t) => {
        const roe = t.realized_pnl != null && t.collateral ? t.realized_pnl / t.collateral : null;
        return (
          <div key={t.id} className="flex items-center gap-3 px-4 py-3">
            <MarketIcon symbol={t.market_id} size={34} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 text-[14px]">
                <span className="font-semibold">{t.market_id}</span>
                <Chip tone={t.direction === "long" ? "bull" : "bear"}>{t.direction === "long" ? "Long" : "Short"} {t.leverage ?? ""}x</Chip>
                {t.status === "liquidated" && <Chip tone="warn">Liquidated</Chip>}
              </div>
              <div className="num text-[12px] text-faint">
                {fmtPrice(t.entry_price)} → {fmtPrice(t.exit_price)} · {t.closed_at ? timeAgo(t.closed_at) : ""}
              </div>
            </div>
            <div className="text-right">
              <div className={cx("num font-bold", pnlColor(t.realized_pnl))}>{fmtUsd(t.realized_pnl, { sign: true })}</div>
              <div className="flex items-center justify-end gap-1.5 text-[12px]">
                <span className={cx("num", pnlColor(roe))}>{fmtPct(roe, { sign: true })}</span>
                {t.close_signature && (
                  <a href={solscanTx(t.close_signature)} target="_blank" rel="noreferrer" className="text-faint hover:text-text" aria-label="View on Solscan">
                    <ExternalLink className="size-3" />
                  </a>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

type RewardRow = {
  id: string;
  kind: "creator" | "tail_rebate" | "referral";
  status: "accruing" | "pending" | "claimable" | "paid" | "void";
  amount: number;
  share: number;
  roi: number | null;
  eligible_fee: number;
  note: string | null;
  post_id: string | null;
  created_at: string;
  claimable_at: string | null;
  payout_signature: string | null;
  trader: string;
  market: string;
  direction: "long" | "short";
  leverage: number | null;
};

const STATUS: Record<RewardRow["status"], { label: string; tone: "bull" | "bear" | "rift" | "neutral" | "warn" }> = {
  accruing: { label: "In progress", tone: "neutral" },
  pending: { label: "On hold", tone: "warn" },
  claimable: { label: "Claimable", tone: "rift" },
  paid: { label: "Paid", tone: "bull" },
  void: { label: "No reward", tone: "neutral" },
};

function Rewards() {
  const toast = useToast();
  const { data, error, isLoading } = useSWR<{
    summary: { total: number; pending: number; claimable: number; paid: number; accruing: number; from_plays: number; from_cashback: number; from_referrals: number };
    history: RewardRow[];
    referral: { code: string; invited: number; trading: number };
    program: { active: boolean; builderFeeBps: number };
  }>("/api/rewards");
  if (error) return <ErrorState message={(error as Error).message} />;
  if (isLoading || !data) return <div className="p-4"><Skeleton className="h-40" /></div>;
  const { summary, history, referral, program } = data;
  const link = typeof location !== "undefined" ? `${location.origin}/?ref=${referral.code}` : "";
  return (
    <div className="space-y-4 p-4">
      <div className="rounded-3xl border border-line bg-surface p-5">
        <div className="flex items-center gap-2 text-[13px] text-muted"><Gift className="size-4 text-rift" /> Plays rewards earned</div>
        <div className="num mt-1 text-[32px] font-bold">{fmtUsd(summary.total, { decimals: summary.total < 10 ? 4 : 2 })}</div>
        <div className="mt-3 grid grid-cols-3 gap-2 text-[12px]">
          <Cell k="On hold" v={fmtUsd(summary.pending, { decimals: 4 })} />
          <Cell k="Claimable" v={fmtUsd(summary.claimable, { decimals: 4 })} />
          <Cell k="Paid" v={fmtUsd(summary.paid, { decimals: 4 })} />
        </div>
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 border-t border-line-soft pt-3 text-[12px] text-faint">
          <span>Plays <span className="num text-text">{fmtUsd(summary.from_plays, { decimals: 4 })}</span></span>
          <span>Cashback <span className="num text-text">{fmtUsd(summary.from_cashback, { decimals: 4 })}</span></span>
          <span>Referrals <span className="num text-text">{fmtUsd(summary.from_referrals, { decimals: 4 })}</span></span>
          {summary.accruing > 0 && <span>{summary.accruing} copy{summary.accruing === 1 ? "" : "s"} still open</span>}
        </div>
        <p className="mt-3 text-[12px] text-faint">Rewards settle when the trade closes, wait {REWARDS.holdDays} days, then are paid in USDC to your wallet weekly.</p>
      </div>

      <div className="rounded-2xl border border-line-soft bg-surface p-4">
        <div className="text-[14px] font-bold">How it works</div>
        {!program.active && <p className="mt-1 text-[12px] text-warn">Rewards start once RIFT&apos;s builder fee is live. Copies and invites already count.</p>}
        <div className="mt-3 space-y-2.5 text-[13px]">
          <HowRow icon={<Zap className="size-3.5 fill-current" />} tone="bg-bull text-[#04140d]" title="Someone copies your play">
            You earn {pct(REWARDS.baseCreatorShare)}–{pct(REWARDS.maxCreatorShare)} of RIFT&apos;s fee on their trade, more the better it does. A copy that makes 100%+ on margin pays the full {pct(REWARDS.maxCreatorShare)}.
          </HowRow>
          <HowRow icon={<RotateCcw className="size-3.5" />} tone="bg-surface-3 text-text" title="Your copy closes at a loss">
            You get {pct(REWARDS.tailRebateShare)} of the fee back. The caller earns nothing on it.
          </HowRow>
          <HowRow icon={<UserPlus className="size-3.5" />} tone="bg-rift text-white" title="Invite traders">
            {pct(REWARDS.referralShare)} of RIFT&apos;s fee on every trade they make for {REWARDS.referralMonths} months.
          </HowRow>
        </div>
        <p className="mt-3 text-[11px] text-faint">Copies count when held over 2 minutes with at least ${REWARDS.minNotionalUsd} size.</p>
      </div>

      <div className="rounded-2xl border border-line-soft bg-surface p-4">
        <div className="flex items-baseline justify-between">
          <span className="text-[14px] font-bold">Your invite link</span>
          <span className="text-[12px] text-faint"><span className="num text-text">{referral.invited}</span> joined · <span className="num text-text">{referral.trading}</span> trading</span>
        </div>
        <button
          onClick={async () => {
            await navigator.clipboard.writeText(link);
            toast({ tone: "info", text: "Invite link copied" });
          }}
          className="mt-2 flex w-full items-center gap-2 rounded-xl bg-surface-2 px-3 py-2.5 text-left text-[13px] hover:bg-surface-3"
        >
          <span className="num min-w-0 flex-1 truncate text-muted">{link.replace(/^https?:\/\//, "")}</span>
          <Copy className="size-4 shrink-0 text-rift" />
        </button>
      </div>

      {history.length ? (
        <div className="divide-y divide-line-soft rounded-2xl border border-line-soft">
          {history.map((r) => (
            <RewardItem key={r.id} r={r} />
          ))}
        </div>
      ) : (
        <Empty title="No rewards yet" body="Post plays people want to copy, or share your invite link." />
      )}
    </div>
  );
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

function HowRow({ icon, tone, title, children }: { icon: ReactNode; tone: string; title: string; children: ReactNode }) {
  return (
    <div className="flex gap-3">
      <span className={cx("mt-0.5 grid size-6 shrink-0 place-items-center rounded-full", tone)}>{icon}</span>
      <div>
        <div className="font-semibold">{title}</div>
        <div className="text-muted">{children}</div>
      </div>
    </div>
  );
}

function RewardItem({ r }: { r: RewardRow }) {
  const pos = `${r.market} ${r.leverage ? `${Math.round(r.leverage)}x ` : ""}${r.direction}`;
  const roi = r.roi != null ? <span className={cx("num", pnlColor(r.roi))}>{fmtPct(r.roi, { sign: true })}</span> : null;
  const title =
    r.kind === "creator" ? (
      <>@{r.trader} copied {r.post_id ? <Link href={`/post/${r.post_id}`} className="text-rift hover:underline">your play</Link> : "your play"}: {pos}</>
    ) : r.kind === "tail_rebate" ? (
      <>Cashback on your {pos} copy</>
    ) : (
      <>Referral: @{r.trader} traded {pos}</>
    );
  const st = STATUS[r.status];
  return (
    <div className="flex items-center justify-between gap-3 px-4 py-3 text-[13px]">
      <div className="min-w-0">
        <div className="font-semibold">{title}</div>
        <div className="text-[12px] text-faint">
          {timeAgo(r.created_at)}
          {r.status === "accruing" ? " · settles when it closes" : <> · closed {roi}{r.share > 0 && <> · {pct(r.share)} of <span className="num">{fmtUsd(r.eligible_fee, { decimals: 4 })}</span> fee</>}</>}
          {r.note && ` · ${r.note}`}
          {r.status === "pending" && r.claimable_at && ` · claimable ${new Date(r.claimable_at).toLocaleDateString()}`}
        </div>
      </div>
      <div className="shrink-0 text-right">
        <div className={cx("num font-bold", r.amount > 0 ? "text-bull" : "text-faint")}>{r.status === "accruing" ? "…" : `+${fmtUsd(r.amount, { decimals: 4 })}`}</div>
        {r.payout_signature ? (
          <a href={solscanTx(r.payout_signature)} target="_blank" rel="noreferrer"><Chip tone="bull">Paid</Chip></a>
        ) : (
          <Chip tone={st.tone}>{st.label}</Chip>
        )}
      </div>
    </div>
  );
}
