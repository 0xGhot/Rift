"use client";
import { useEffect, useState } from "react";
import useSWR, { mutate as globalMutate } from "swr";
import { useSolana } from "./wallet";
import { Check, ChevronDown, ExternalLink, Loader2, Share2, X, Zap } from "lucide-react";
import { useSheets, type TradeRequest } from "./providers";
import { useAccount } from "./shell";
import { usePhoenixActions } from "./funds";
import { Sheet, Button, MarketIcon, Avatar, Chip, cx, inputCls } from "./ui";
import { api, ApiError } from "@/lib/client/api";
import { signAndSend, friendlyTxError } from "@/lib/client/tx";
import { useMarks } from "@/lib/client/hooks";
import { fmtPct, fmtPrice, fmtUsd, solscanTx } from "@/lib/format";
import type { PerpMarket, SerializedIx } from "@/lib/phoenix/types";

type Step = { key: string; label: string; state: "todo" | "active" | "done" | "error" };
type Quote = { instructions: SerializedIx[]; quantity: number; notionalUsd: number; markPrice: number; estimatedLiquidationPrice: number | null; estimatedFeeUsd: number };

export function TradeSheetHost() {
  const { trade, close } = useSheets();
  return (
    <Sheet open={Boolean(trade)} onClose={() => close("trade")}>
      {trade && <TradeFlow key={`${trade.symbol}-${trade.direction}-${trade.copyFrom?.id ?? ""}`} req={trade} onClose={() => close("trade")} />}
    </Sheet>
  );
}

/** TP/SL must sit on the profitable / losing side of the current price. */
function tpslProblem(direction: "long" | "short", mark: number | null, tp: number | null, sl: number | null) {
  if (!mark) return null;
  if (tp != null && (direction === "long" ? tp <= mark : tp >= mark)) return `Take-profit must be ${direction === "long" ? "above" : "below"} ${fmtPrice(mark)}`;
  if (sl != null && (direction === "long" ? sl >= mark : sl <= mark)) return `Stop-loss must be ${direction === "long" ? "below" : "above"} ${fmtPrice(mark)}`;
  return null;
}

/**
 * A copy waits for the market and the copier's balance, so it can open straight on Review with the
 * caller's setup sized to the copier: the same share of balance, leverage, TP and SL.
 */
function TradeFlow({ req, onClose }: { req: TradeRequest; onClose: () => void }) {
  const { data: mdata, error: merr } = useSWR<{ market: PerpMarket }>(`/api/markets/perps/${req.symbol}`);
  const { data: acctData, error: acctErr } = useAccount();
  const marks = useMarks();
  const actions = usePhoenixActions();
  if (!req.copyFrom || merr || acctErr) return <TradeForm req={req} onClose={onClose} init={null} />;
  const market = mdata?.market;
  const mark = marks[req.symbol] ?? market?.markPrice ?? null;
  if (!market || !mark || !acctData) {
    return (
      <div className="flex flex-col items-center gap-3 px-5 py-14 text-sm text-muted">
        <Loader2 className="size-6 animate-spin text-rift" />
        Matching @{req.copyFrom.author.username}&apos;s play…
      </div>
    );
  }
  const available = acctData.account.crossCollateral + acctData.walletUsdc;
  const pct = req.presetCollateralPct ?? null;
  const c = pct && available > 0 ? Math.floor(available * pct * 100) / 100 : 0;
  const ok = c >= 1 && c <= available + 1e-9 && !tpslProblem(req.direction, mark, req.presetTp ?? null, req.presetSl ?? null) && actions.ready;
  return <TradeForm req={req} onClose={onClose} init={{ collateral: c >= 1 ? String(c) : "", review: ok }} />;
}

function TradeForm({ req, onClose, init }: { req: TradeRequest; onClose: () => void; init: { collateral: string; review: boolean } | null }) {
  const { data: mdata, error: merr } = useSWR<{ market: PerpMarket }>(`/api/markets/perps/${req.symbol}`);
  const market = mdata?.market;
  const marks = useMarks();
  const mark = marks[req.symbol] ?? market?.markPrice ?? null;
  const { data: acctData, mutate: refreshAcct } = useAccount();
  const acct = acctData?.account;
  const walletUsdc = acctData?.walletUsdc ?? 0;
  const actions = usePhoenixActions();
  const { connection, publicKey, signTransaction } = useSolana();
  const { openCompose } = useSheets();

  const [direction, setDirection] = useState(req.direction);
  const [collateral, setCollateral] = useState(init?.collateral ?? "");
  const [rawLeverage, setLeverage] = useState(Math.max(1, Math.round(req.presetLeverage ?? 5)));
  const [showTpSl, setShowTpSl] = useState(Boolean(req.presetTp || req.presetSl));
  const [tp, setTp] = useState(req.presetTp ? String(req.presetTp) : "");
  const [sl, setSl] = useState(req.presetSl ? String(req.presetSl) : "");
  const [phase, setPhase] = useState<"form" | "review" | "exec" | "done">(init?.review ? "review" : "form");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteErr, setQuoteErr] = useState<string | null>(null);
  const [steps, setSteps] = useState<Step[]>([]);
  const [result, setResult] = useState<{ signature: string; tradeId: string | null } | null>(null);
  const [execErr, setExecErr] = useState<string | null>(null);
  const [recordErr, setRecordErr] = useState<string | null>(null);

  const maxLev = market?.maxLeverage ?? 20;
  const leverage = Math.min(rawLeverage, Math.max(1, Math.floor(maxLev)));

  const c = Number(collateral) || 0;
  const available = (acct?.crossCollateral ?? 0) + walletUsdc;
  const needsDeposit = acct ? Math.max(0, c - acct.crossCollateral) : c;
  const notional = c * leverage;
  const estFee = market ? notional * market.takerFee : null;
  const tpN = tp ? Number(tp) : null;
  const slN = sl ? Number(sl) : null;

  const tpslError = tpslProblem(direction, mark, tpN, slN);
  const formError =
    c <= 0 ? null : c < 1 ? "Minimum collateral is $1" : c > available + 1e-9 ? `You have ${fmtUsd(available)} available` : tpslError;
  const canReview = Boolean(market && mark && c >= 1 && !formError && actions.ready);
  const levPct = ((leverage - 1) / Math.max(1, maxLev - 1)) * 100;
  const levColor = leverage <= maxLev * 0.25 ? "var(--color-bull)" : leverage <= maxLev * 0.6 ? "var(--color-warn)" : "var(--color-bear)";
  const tone = direction === "long" ? "bull" : "bear";
  const copyFrom = req.copyFrom;

  // A copy that opened on Review needs its quote.
  useEffect(() => {
    if (!init?.review || (needsDeposit > 0 || !acct?.registered)) return;
    let live = true;
    buildQuote().then(
      (q) => live && setQuote(q),
      (e: Error) => live && setQuoteErr(e.message),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function review() {
    setQuote(null);
    setQuoteErr(null);
    setPhase("review");
    if (needsDeposit > 0 || !acct?.registered) return; // Phoenix can only quote once collateral is in the account.
    try {
      setQuote(await buildQuote());
    } catch (e) {
      setQuoteErr((e as Error).message);
    }
  }

  function buildQuote() {
    return api<Quote>("/api/perps/order", "POST", {
      symbol: req.symbol,
      direction,
      collateral: c,
      leverage,
      takeProfit: tpN,
      stopLoss: slN,
    });
  }

  function setStep(key: string, state: Step["state"]) {
    setSteps((s) => s.map((x) => (x.key === key ? { ...x, state } : x)));
  }

  /**
   * Links the confirmed transaction to RIFT (copy attribution, the play, PnL tracking). The position
   * is already open on Phoenix, so this runs behind the success screen instead of blocking it.
   */
  async function record(signature: string) {
    const intent = {
      symbol: req.symbol,
      direction,
      collateral: c,
      leverage,
      takeProfit: tpN,
      stopLoss: slN,
      postId: req.postId ?? null,
      copiedFromPostId: copyFrom?.id ?? null,
      riskPct: available > 0 ? Math.min(1, c / available) : null,
    };
    for (let i = 0; i < 5; i++) {
      try {
        const res = await api<{ status: string; tradeId?: string }>("/api/perps/confirm", "POST", { kind: "open", signature, intent });
        if (res.tradeId) {
          setResult({ signature, tradeId: res.tradeId });
          void globalMutate((k) => typeof k === "string" && (k.startsWith("/api/perps/positions") || k.startsWith("/api/posts")));
          return;
        }
      } catch (e) {
        // Only "not confirmed yet" is worth retrying; anything else won't change.
        if (!(e instanceof ApiError && e.code === "not_confirmed")) {
          setRecordErr((e as Error).message);
          return;
        }
      }
      await new Promise((r) => setTimeout(r, 2000));
    }
    setRecordErr("Your position is open. RIFT is still syncing it; it'll show in Portfolio shortly.");
  }

  async function execute() {
    if (!publicKey || !signTransaction) return;
    const plan: Step[] = [];
    if (!acct?.registered) plan.push({ key: "register", label: "Create Phoenix account", state: "todo" });
    if (needsDeposit > 0) plan.push({ key: "deposit", label: `Deposit ${fmtUsd(needsDeposit)} USDC`, state: "todo" });
    plan.push({ key: "open", label: `Open ${direction} ${req.symbol}`, state: "todo" });
    setSteps(plan);
    setExecErr(null);
    setPhase("exec");
    let current = "";
    try {
      if (!acct?.registered) {
        current = "register";
        setStep("register", "active");
        await actions.register();
        setStep("register", "done");
      }
      if (needsDeposit > 0) {
        current = "deposit";
        setStep("deposit", "active");
        // Round up to the cent so isolated transfer never comes up short.
        await actions.deposit(Math.ceil(needsDeposit * 100) / 100);
        setStep("deposit", "done");
        await refreshAcct();
      }
      current = "open";
      setStep("open", "active");
      const q = quote ?? (await buildQuote());
      setQuote(q);
      const signature = await signAndSend(connection, publicKey, signTransaction, q.instructions);
      setStep("open", "done");
      setResult({ signature, tradeId: null });
      setPhase("done");
      void refreshAcct();
      void record(signature);
    } catch (e) {
      setStep(current, "error");
      setExecErr(friendlyTxError(e));
    }
  }

  if (merr) {
    return (
      <div className="p-6 text-center text-sm text-muted">
        {req.symbol} isn&apos;t tradable on Phoenix right now.
        <div className="mt-4">
          <Button onClick={onClose}>Close</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col">
      {/* Header */}
      <div className="flex items-center gap-3 px-5 pb-3 pt-4">
        <MarketIcon src={market?.logoUri} symbol={req.symbol} size={42} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="text-lg font-bold">{req.symbol}</span>
            {market && <Chip>{market.maxLeverage}x max</Chip>}
          </div>
          <div className="num text-sm text-muted">Mark {fmtPrice(mark)}</div>
        </div>
        <button onClick={onClose} className="rounded-full p-1.5 text-muted hover:bg-surface-2" aria-label="Close">
          <X className="size-5" />
        </button>
      </div>

      {copyFrom && phase !== "done" && phase !== "exec" && (
        <div className="mx-5 mb-3 flex items-center gap-2.5 rounded-2xl bg-surface-2 px-3 py-2.5 text-[13px]">
          <Avatar src={copyFrom.author.avatar_url} name={copyFrom.author.username} size={24} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1 text-muted">
              <Zap className="size-3.5 fill-rift text-rift" /> Copying <b className="text-text">@{copyFrom.author.username}</b>
            </div>
            <div className="num truncate text-[12px] text-faint">
              {[
                req.presetCollateralPct ? `${fmtPct(req.presetCollateralPct, { decimals: 0 })} of balance` : null,
                req.presetLeverage ? `${Math.round(req.presetLeverage)}x` : null,
                req.presetTp ? `TP ${fmtPrice(req.presetTp)}` : null,
                req.presetSl ? `SL ${fmtPrice(req.presetSl)}` : null,
              ]
                .filter(Boolean)
                .join(" · ") || "Same market and side"}
            </div>
          </div>
        </div>
      )}

      {phase === "form" && (
        <div className="space-y-5 px-5 pb-6">
          <div className="grid grid-cols-2 gap-1 rounded-2xl bg-surface-2 p-1">
            {(["long", "short"] as const).map((d) => (
              <button
                key={d}
                onClick={() => setDirection(d)}
                className={cx(
                  "rounded-xl py-2.5 text-[15px] font-bold capitalize transition",
                  direction === d ? (d === "long" ? "bg-bull text-[#04140d]" : "bg-bear text-[#1a0308]") : "text-muted",
                )}
              >
                {d}
              </button>
            ))}
          </div>

          <div>
            <div className="mb-2 flex items-baseline justify-between text-[13px]">
              <span className="font-medium text-muted">Collateral</span>
              <span className="text-faint">
                Available <span className="num text-text">{acctData ? fmtUsd(available) : "…"}</span>
              </span>
            </div>
            <div className="relative">
              <span className="num pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-3xl text-faint">$</span>
              <input
                inputMode="decimal"
                value={collateral}
                onChange={(e) => setCollateral(e.target.value.replace(/[^0-9.]/g, ""))}
                placeholder="0"
                className={cx(inputCls, "num h-[72px] rounded-2xl pl-10 text-4xl font-bold")}
              />
            </div>
            <div className="mt-2 grid grid-cols-4 gap-2">
              {[0.1, 0.25, 0.5, 1].map((f) => (
                <button
                  key={f}
                  disabled={!available}
                  onClick={() => setCollateral(String(Math.floor(available * f * 100) / 100))}
                  className="rounded-xl bg-surface-2 py-2 text-[13px] font-semibold text-muted hover:text-text disabled:opacity-40"
                >
                  {f === 1 ? "Max" : `${f * 100}%`}
                </button>
              ))}
            </div>
            {acct && needsDeposit > 0 && c > 0 && !formError && (
              <p className="mt-2 text-[12px] text-muted">Deposits {fmtUsd(needsDeposit)} to Phoenix first.</p>
            )}
          </div>

          <div>
            <div className="mb-3 flex items-baseline justify-between">
              <span className="text-[13px] font-medium text-muted">Leverage</span>
              <span className="num text-xl font-bold" style={{ color: levColor }}>
                {leverage}x
              </span>
            </div>
            <input
              type="range"
              className="lev w-full"
              min={1}
              max={Math.floor(maxLev)}
              step={1}
              value={leverage}
              onChange={(e) => setLeverage(Number(e.target.value))}
              style={{ ["--fill" as string]: `${levPct}%`, ["--fill-color" as string]: levColor }}
            />
            <div className="num mt-1.5 flex justify-between text-[11px] text-faint">
              <span>1x</span>
              <span>{Math.floor(maxLev)}x</span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 rounded-2xl bg-surface-2 p-3.5 text-[13px]">
            <Row label="Position size" value={c ? fmtUsd(notional) : "—"} />
            <Row label="Est. taker fee" value={c && estFee != null ? fmtUsd(estFee, { decimals: 2 }) : "—"} />
            <Row label="Size" value={c && mark ? `${(notional / mark).toPrecision(4)} ${req.symbol}` : "—"} />
            <Row label="Margin" value="Isolated" />
          </div>

          <div>
            <button onClick={() => setShowTpSl((s) => !s)} className="flex w-full items-center justify-between text-[13px] font-semibold text-muted">
              Take-profit / Stop-loss {tp || sl ? <Chip tone="rift">set</Chip> : <span className="text-faint">optional</span>}
              <ChevronDown className={cx("size-4 transition", showTpSl && "rotate-180")} />
            </button>
            {showTpSl && (
              <div className="mt-3 grid grid-cols-2 gap-3">
                <input inputMode="decimal" value={tp} onChange={(e) => setTp(e.target.value.replace(/[^0-9.]/g, ""))} placeholder="TP price" className={cx(inputCls, "num")} />
                <input inputMode="decimal" value={sl} onChange={(e) => setSl(e.target.value.replace(/[^0-9.]/g, ""))} placeholder="SL price" className={cx(inputCls, "num")} />
              </div>
            )}
          </div>

          {formError && <p className="text-[13px] font-medium text-bear">{formError}</p>}
          {!actions.ready && <p className="text-[13px] text-warn">Reconnect your wallet to trade.</p>}
          <Button variant={tone} size="lg" className="w-full capitalize" disabled={!canReview} onClick={() => void review()}>
            Review {direction} {req.symbol}
          </Button>
        </div>
      )}

      {phase === "review" && (
        <div className="space-y-4 px-5 pb-6">
          <div className="rounded-2xl bg-surface-2 p-4">
            <div className="text-2xl font-bold capitalize">
              <span className={direction === "long" ? "text-bull" : "text-bear"}>
                {direction} {leverage}x
              </span>{" "}
              {req.symbol}
            </div>
            <div className="num mt-1 text-[14px] text-muted">
              {fmtUsd(c)} margin · {fmtUsd(quote?.notionalUsd ?? notional)} position
            </div>
          </div>
          <div className="space-y-2.5 px-1 text-[14px]">
            <Line label="Entry (est.)" value={fmtPrice(quote?.markPrice ?? mark)} />
            <Line
              label="Liquidation (est.)"
              value={quote ? fmtPrice(quote.estimatedLiquidationPrice) : needsDeposit > 0 ? "After deposit" : "…"}
            />
            <Line label="Fees (est.)" value={fmtUsd(quote?.estimatedFeeUsd ?? estFee, { decimals: 2 })} />
            {tpN != null && <Line label="Take-profit" value={fmtPrice(tpN)} />}
            {slN != null && <Line label="Stop-loss" value={fmtPrice(slN)} />}
            {needsDeposit > 0 && <Line label="Deposit first" value={fmtUsd(Math.ceil(needsDeposit * 100) / 100)} />}
            {!acct?.registered && <Line label="One-time setup" value="Phoenix account" />}
          </div>
          {quoteErr && <p className="text-[13px] text-bear">{quoteErr}</p>}
          <p className="text-center text-[12px] text-faint">Market order on Phoenix. Fill may differ slightly.</p>
          <div className="flex gap-3">
            <Button variant="outline" size="lg" className="flex-1" onClick={() => setPhase("form")}>
              {copyFrom ? "Adjust" : "Back"}
            </Button>
            <Button variant={tone} size="lg" className="flex-[2] capitalize" disabled={Boolean(quoteErr)} onClick={() => void execute()}>
              Confirm {direction}
            </Button>
          </div>
        </div>
      )}

      {(phase === "exec" || phase === "done") && (
        <div className="space-y-4 px-5 pb-6">
          <ol className="space-y-1">
            {steps.map((s) => (
              <li key={s.key} className="flex items-center gap-3 rounded-xl px-1 py-2.5">
                <span
                  className={cx(
                    "flex size-7 items-center justify-center rounded-full border",
                    s.state === "done" && "border-bull bg-bull text-[#04140d]",
                    s.state === "active" && "border-rift text-rift",
                    s.state === "error" && "border-bear text-bear",
                    s.state === "todo" && "border-line text-faint",
                  )}
                >
                  {s.state === "done" ? <Check className="size-4" /> : s.state === "active" ? <Loader2 className="size-4 animate-spin" /> : s.state === "error" ? <X className="size-4" /> : null}
                </span>
                <span className={cx("text-[15px]", s.state === "todo" ? "text-faint" : "text-text")}>{s.label}</span>
              </li>
            ))}
          </ol>
          {execErr && <p className="rounded-xl bg-surface-2 p-3 text-[13px] text-bear">{execErr}</p>}
          {phase === "done" && result && (
            <div className="rounded-2xl bg-surface-2 p-4 text-center animate-rise">
              <div className="mx-auto mb-2 grid size-10 place-items-center rounded-full bg-bull text-[#04140d]">
                <Check className="size-5" />
              </div>
              <div className="text-lg font-bold capitalize">
                {direction} {leverage}x {req.symbol} open
              </div>
              <a href={solscanTx(result.signature)} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 text-[13px] text-muted hover:text-text">
                View transaction <ExternalLink className="size-3" />
              </a>
              {recordErr && <p className="mt-2 text-[12px] text-faint">{recordErr}</p>}
            </div>
          )}
          <div className="flex gap-3">
            {phase === "done" && !req.postId && !recordErr ? (
              <>
                <Button variant="outline" size="lg" className="flex-1" onClick={onClose}>
                  Done
                </Button>
                <Button
                  variant="primary"
                  size="lg"
                  className="flex-[2]"
                  loading={!result?.tradeId}
                  onClick={() => {
                    if (!result?.tradeId) return;
                    onClose();
                    openCompose({ kind: "position", tradeId: result.tradeId, symbol: req.symbol });
                  }}
                >
                  <Share2 className="size-4" /> Share as play
                </Button>
              </>
            ) : execErr ? (
              <>
                <Button variant="outline" size="lg" className="flex-1" onClick={onClose}>
                  Close
                </Button>
                <Button variant={tone} size="lg" className="flex-[2]" onClick={() => void execute()}>
                  Try again
                </Button>
              </>
            ) : phase === "done" ? (
              <Button size="lg" className="w-full" onClick={onClose}>
                Done
              </Button>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-faint">{label}</div>
      <div className="num mt-0.5 font-semibold">{value}</div>
    </div>
  );
}
function Line({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-muted">{label}</span>
      <span className="num font-semibold">{value}</span>
    </div>
  );
}

