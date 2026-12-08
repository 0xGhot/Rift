"use client";
import { useEffect, useState } from "react";
import useSWR from "swr";
import { useSolana } from "./wallet";
import { PublicKey } from "@solana/web3.js";
import { ExternalLink, Share2, ShieldCheck, X } from "lucide-react";
import { useSheets, type PredictRequest } from "./providers";
import { Sheet, Button, cx, inputCls, useToast } from "./ui";
import { api } from "@/lib/client/api";
import { fromBase64, toBase64, friendlyTxError } from "@/lib/client/tx";
import { fmtUsd, solscanTx } from "@/lib/format";
import type { PredictionMarket, PredictionOrderBuild } from "@/lib/predictions/types";

const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const MIN_ORDER = 5;

export function PredictSheetHost() {
  const { predict, close } = useSheets();
  return (
    <Sheet open={Boolean(predict)} onClose={() => close("predict")}>
      {predict && <PredictFlow key={`${predict.ticker}-${predict.outcome}`} req={predict} onClose={() => close("predict")} />}
    </Sheet>
  );
}

function useUsdcBalance() {
  const { connection, publicKey } = useSolana();
  const [bal, setBal] = useState<number | null>(null);
  useEffect(() => {
    if (!publicKey) return;
    let live = true;
    connection
      .getParsedTokenAccountsByOwner(publicKey, { mint: new PublicKey(USDC_MINT) })
      .then((r) => live && setBal(r.value.reduce((s, a) => s + Number(a.account.data.parsed?.info?.tokenAmount?.uiAmount ?? 0), 0)))
      .catch(() => live && setBal(null));
    return () => {
      live = false;
    };
  }, [connection, publicKey]);
  return bal;
}

function PredictFlow({ req, onClose }: { req: PredictRequest; onClose: () => void }) {
  const { data, error } = useSWR<{ market?: PredictionMarket }>(`/api/predictions/${encodeURIComponent(req.ticker)}`);
  const m = data?.market;
  const [outcome, setOutcome] = useState(req.outcome);
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [quote, setQuote] = useState<PredictionOrderBuild | null>(null);
  const [done, setDone] = useState<{ signature: string; participationId: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const { signTransaction } = useSolana();
  const { openCompose } = useSheets();
  const usdc = useUsdcBalance();
  const toast = useToast();

  const n = Number(amount) || 0;
  const yes = m?.yesPrice ?? null;
  const price = outcome === "yes" ? (m?.yesAsk ?? yes) : (m?.noAsk ?? (yes != null ? 1 - yes : null));
  const estShares = price ? n / price : null;

  async function getQuote() {
    setErr(null);
    setBusy("Getting a quote…");
    try {
      setQuote(await api("/api/predictions/order", "POST", { ticker: req.ticker, outcome, amount: n }));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function confirm() {
    if (!quote || !signTransaction) return;
    setErr(null);
    try {
      setBusy("Approve in your wallet…");
      const signed = await signTransaction(fromBase64(quote.transaction));
      setBusy("Placing your order and verifying…");
      const res = await api<{ signature: string; participationId: string }>("/api/predictions/submit", "POST", {
        signedTransaction: toBase64(signed),
        context: quote.context,
        ticker: req.ticker,
        outcome,
        amount: quote.costUsd || n,
        avgPrice: quote.avgPrice,
      });
      setDone(res);
      toast({ tone: "success", text: "Prediction placed and verified", href: solscanTx(res.signature), hrefLabel: "Tx" });
    } catch (e) {
      setErr(friendlyTxError(e));
    } finally {
      setBusy(null);
    }
  }

  if (error) return <div className="p-6 text-center text-sm text-bear">{(error as Error).message}</div>;

  return (
    <div className="space-y-5 px-5 pb-6 pt-4">
      <div className="flex items-start gap-3">
        {m?.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={m.imageUrl} alt="" className="size-11 rounded-xl object-cover" />
        ) : (
          <div className="size-11 rounded-xl bg-surface-3" />
        )}
        <div className="min-w-0 flex-1">
          <div className="text-[12px] text-faint">{m?.eventTitle}</div>
          <div className="font-semibold leading-snug">{m?.title ?? "Loading…"}</div>
        </div>
        <button onClick={onClose} className="rounded-full p-1.5 text-muted hover:bg-surface-2" aria-label="Close">
          <X className="size-5" />
        </button>
      </div>

      {done ? (
        <div className="space-y-4">
          <div className="rounded-2xl border border-bull/30 bg-bull-soft p-4 text-center animate-rise">
            <div className="text-lg font-bold">
              You bought {outcome === "yes" ? m?.yesLabel || "Yes" : m?.noLabel || "No"}
            </div>
            <p className="mt-1 text-[13px] text-muted">Your order is on-chain. It fills in a few seconds and shows up in Portfolio.</p>
            <a href={solscanTx(done.signature)} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 text-[13px] text-muted hover:text-text">
              View transaction <ExternalLink className="size-3" />
            </a>
          </div>
          <Button
            variant="primary"
            size="lg"
            className="w-full"
            onClick={() => {
              onClose();
              openCompose({ kind: "prediction", predictionTicker: req.ticker, predictionOutcome: outcome, participationId: done.participationId });
            }}
          >
            <Share2 className="size-4" /> Share your call
          </Button>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2">
            {(["yes", "no"] as const).map((o) => {
              const p = o === "yes" ? yes : yes != null ? 1 - yes : null;
              return (
                <button
                  key={o}
                  onClick={() => {
                    setOutcome(o);
                    setQuote(null);
                  }}
                  className={cx(
                    "rounded-2xl border px-3 py-3 text-left transition",
                    outcome === o ? (o === "yes" ? "border-bull bg-bull-soft" : "border-bear bg-bear-soft") : "border-line bg-surface-2",
                  )}
                >
                  <div className="text-[13px] text-muted">{o === "yes" ? m?.yesLabel || "Yes" : m?.noLabel || "No"}</div>
                  <div className={cx("num text-2xl font-bold", o === "yes" ? "text-bull" : "text-bear")}>{p != null ? `${Math.round(p * 100)}%` : "—"}</div>
                </button>
              );
            })}
          </div>
          <div>
            <div className="mb-2 flex justify-between text-[13px]">
              <span className="font-medium text-muted">Amount</span>
              <span className="text-faint">
                USDC balance <span className="num text-text">{usdc == null ? "—" : fmtUsd(usdc)}</span>
              </span>
            </div>
            <div className="relative">
              <span className="num pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-3xl text-faint">$</span>
              <input
                inputMode="decimal"
                value={amount}
                onChange={(e) => {
                  setAmount(e.target.value.replace(/[^0-9.]/g, ""));
                  setQuote(null);
                }}
                placeholder="0"
                className={cx(inputCls, "num h-[72px] rounded-2xl pl-10 text-4xl font-bold")}
              />
            </div>
            <div className="mt-2 grid grid-cols-4 gap-2">
              {[5, 10, 25, 50].map((v) => (
                <button key={v} onClick={() => { setAmount(String(v)); setQuote(null); }} className="rounded-xl bg-surface-2 py-2 text-[13px] font-semibold text-muted hover:text-text">
                  ${v}
                </button>
              ))}
            </div>
          </div>
          <div className="space-y-2 rounded-2xl border border-line-soft p-4 text-[14px]">
            <div className="flex justify-between">
              <span className="text-muted">{quote ? "Contracts" : "Est. contracts"}</span>
              <span className="num font-semibold">{quote ? quote.contracts.toFixed(2) : estShares ? estShares.toFixed(2) : "—"}</span>
            </div>
            {quote?.avgPrice != null && (
              <div className="flex justify-between">
                <span className="text-muted">Avg. price</span>
                <span className="num">{(quote.avgPrice * 100).toFixed(1)}¢</span>
              </div>
            )}
            {quote && (
              <div className="flex justify-between">
                <span className="text-muted">Fees</span>
                <span className="num">{fmtUsd(quote.feeUsd)}</span>
              </div>
            )}
            <div className="flex justify-between">
              <span className="text-muted">Pays if right</span>
              <span className="num font-semibold text-bull">{quote ? fmtUsd(quote.payoutUsd) : estShares ? `≈ ${fmtUsd(estShares)}` : "—"}</span>
            </div>
          </div>
          {err && <p className="text-[13px] text-bear">{err}</p>}
          <p className="flex gap-2 text-[12px] text-faint">
            <ShieldCheck className="size-4 shrink-0 text-rift" /> Paid in USDC through Jupiter on Solana; each winning contract pays $1. Not available in the US, South Korea or Australia.
          </p>
          {!quote ? (
            <Button variant={outcome === "yes" ? "bull" : "bear"} size="lg" className="w-full" disabled={n < MIN_ORDER || m?.status !== "open"} loading={Boolean(busy)} onClick={() => void getQuote()}>
              {m && m.status !== "open" ? "Market not open" : n > 0 && n < MIN_ORDER ? `Minimum $${MIN_ORDER}` : busy ?? "Review"}
            </Button>
          ) : (
            <Button variant={outcome === "yes" ? "bull" : "bear"} size="lg" className="w-full" loading={Boolean(busy)} onClick={() => void confirm()}>
              {busy ?? `Buy ${outcome === "yes" ? "Yes" : "No"} for ${fmtUsd(n)}`}
            </Button>
          )}
        </>
      )}
    </div>
  );
}
