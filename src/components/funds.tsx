"use client";
import { Fragment, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import useSWR, { mutate as globalMutate } from "swr";
import QRCode from "qrcode";
import { LAMPORTS_PER_SOL } from "@solana/web3.js";
import { useSolana } from "./wallet";
import { ArrowDownToLine, ArrowRight, ArrowUpFromLine, CandlestickChart, Check, CheckCircle2, Copy, Fuel, Info, Vote } from "lucide-react";
import { Sheet, Button, Segmented, Skeleton, inputCls, useToast, cx } from "./ui";
import { useAccount } from "./shell";
import { api } from "@/lib/client/api";
import { buildTx, signAndSend, toBase64, friendlyTxError, confirmSignature } from "@/lib/client/tx";
import { fmtUsd, solscanTx } from "@/lib/format";
import type { SerializedIx } from "@/lib/phoenix/types";

/** Phoenix onboarding + collateral actions, shared by the funds sheet and the trade sheet. */
export function usePhoenixActions() {
  const { connection, publicKey, signTransaction } = useSolana();
  const ready = Boolean(publicKey && signTransaction);

  async function register(): Promise<string> {
    if (!publicKey || !signTransaction) throw new Error("Connect your wallet first.");
    // GET builds the unsigned instructions; POST hands the signed tx to Phoenix, which co-signs and submits.
    const built = await fetch("/api/perps/register").then(async (r) => {
      const b = await r.json();
      if (!r.ok) throw new Error(b.error || "Could not prepare Phoenix registration.");
      return b as { instructions: SerializedIx[] };
    });
    const { tx } = await buildTx(connection, publicKey, built.instructions);
    const signed = await signTransaction(tx);
    const { signature } = await api<{ signature: string }>("/api/perps/register", "POST", { transaction: toBase64(signed) });
    await confirmSignature(connection, signature);
    await api("/api/perps/confirm", "POST", { kind: "register", signature });
    return signature;
  }

  async function deposit(amount: number): Promise<string> {
    if (!publicKey || !signTransaction) throw new Error("Connect your wallet first.");
    const { instructions } = await api<{ instructions: SerializedIx[] }>("/api/perps/deposit", "POST", { amount });
    const signature = await signAndSend(connection, publicKey, signTransaction, instructions);
    await api("/api/perps/confirm", "POST", { kind: "deposit", signature, amount });
    return signature;
  }

  async function withdraw(amount: number): Promise<string> {
    if (!publicKey || !signTransaction) throw new Error("Connect your wallet first.");
    const { instructions } = await api<{ instructions: SerializedIx[] }>("/api/perps/withdraw", "POST", { amount });
    const signature = await signAndSend(connection, publicKey, signTransaction, instructions);
    await api("/api/perps/confirm", "POST", { kind: "withdraw", signature, amount });
    return signature;
  }

  return { ready, register, deposit, withdraw };
}

const MIN_SOL_FOR_FEES = 0.005;
// Opening a Phoenix trader account (32 position slots) locks ~0.0084 SOL as Solana account rent,
// once, plus fees. Each isolated position later uses a ~0.0021 SOL child account, reused once closed.
const PHOENIX_SETUP_SOL = 0.009;

/** Live SOL balance of the signed-in wallet (network fees are paid in SOL). */
function useSolBalance() {
  const { connection, publicKey } = useSolana();
  const key = publicKey?.toBase58();
  return useSWR(key ? ["sol-balance", key] : null, () => connection.getBalance(publicKey!).then((l) => l / LAMPORTS_PER_SOL), {
    refreshInterval: 15_000,
  });
}

function useQrCode(text: string | null) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!text) return;
    let live = true;
    QRCode.toDataURL(text, { margin: 1, width: 360, errorCorrectionLevel: "M", color: { dark: "#07080a", light: "#ffffff" } })
      .then((url) => live && setSrc(url))
      .catch(() => live && setSrc(null));
    return () => {
      live = false;
    };
  }, [text]);
  return src;
}

export function FundsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Sheet open={open} onClose={onClose} title="Funds" tall>
      <FundsFlow onClose={onClose} />
    </Sheet>
  );
}

function FundsFlow({ onClose }: { onClose: () => void }) {
  const [mode, setMode] = useState<"deposit" | "withdraw">("deposit");
  const [step, setStep] = useState<"receive" | "use">("receive");
  return (
    <div className="space-y-5 px-5 pb-6 pt-2">
      <Segmented
        value={mode}
        onChange={(m) => {
          setMode(m);
          setStep("receive");
        }}
        items={[
          { value: "deposit", label: "Deposit" },
          { value: "withdraw", label: "Withdraw" },
        ]}
      />
      {mode === "withdraw" ? (
        <PhoenixTransfer mode="withdraw" onDone={onClose} />
      ) : (
        <>
          <Steps step={step} onStep={setStep} />
          {step === "receive" ? <Receive onNext={() => setStep("use")} /> : <PutToWork onDone={onClose} />}
        </>
      )}
    </div>
  );
}

function Steps({ step, onStep }: { step: "receive" | "use"; onStep: (s: "receive" | "use") => void }) {
  const items = [
    { value: "receive" as const, label: "Add funds" },
    { value: "use" as const, label: "Put it to work" },
  ];
  return (
    <div className="flex items-center gap-2 text-[13px]">
      {items.map((it, i) => (
        <Fragment key={it.value}>
          {i > 0 && <span className="h-px flex-1 bg-line" />}
          <button onClick={() => onStep(it.value)} className={cx("flex items-center gap-2 font-semibold transition", step === it.value ? "text-text" : "text-faint hover:text-muted")}>
            <span className={cx("grid size-6 place-items-center rounded-full text-[12px]", step === it.value ? "bg-rift text-white" : "bg-surface-3 text-muted")}>{i + 1}</span>
            {it.label}
          </button>
        </Fragment>
      ))}
    </div>
  );
}

/** Step 1: the wallet address to send USDC (and a little SOL) to, with live balances. */
function Receive({ onNext }: { onNext: () => void }) {
  const { publicKey } = useSolana();
  const address = publicKey?.toBase58() ?? null;
  const qr = useQrCode(address);
  const { data } = useAccount();
  const { data: sol } = useSolBalance();
  const [copied, setCopied] = useState(false);
  const lowSol = sol != null && sol < MIN_SOL_FOR_FEES;

  return (
    <div className="space-y-4">
      <div className="rounded-3xl border border-line bg-surface-2/60 p-4 text-center">
        <div className="mx-auto grid size-44 place-items-center overflow-hidden rounded-2xl bg-white p-2">
          {qr ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={qr} alt="QR code of your Solana wallet address" className="size-full" />
          ) : (
            <Skeleton className="size-full" />
          )}
        </div>
        <div className="mt-3 flex items-center justify-center gap-1.5 text-[12px] font-semibold text-muted">
          <span className="size-1.5 rounded-full bg-bull" /> Your Solana wallet
        </div>
        <div className="num mt-1.5 break-all px-2 text-[13px] leading-relaxed text-text">{address ?? "…"}</div>
        <Button
          size="sm"
          variant="outline"
          className="mt-3"
          disabled={!address}
          onClick={() => {
            if (!address) return;
            void navigator.clipboard.writeText(address);
            setCopied(true);
            setTimeout(() => setCopied(false), 1800);
          }}
        >
          {copied ? <Check className="size-3.5 text-bull" /> : <Copy className="size-3.5" />}
          {copied ? "Copied" : "Copy address"}
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <Stat label="USDC in wallet" value={data ? fmtUsd(data.walletUsdc) : "…"} />
        <Stat label="SOL for fees" value={sol == null ? "…" : `${sol.toFixed(sol < 1 ? 4 : 2)} SOL`} tone={lowSol ? "warn" : undefined} />
      </div>

      <ul className="space-y-2 rounded-2xl bg-surface-2/60 p-3.5 text-[13px] text-muted">
        <li className="flex gap-2">
          <Info className="mt-0.5 size-4 shrink-0 text-rift" />
          <span>
            Send <b className="text-text">USDC on the Solana network</b> to this address. From an exchange, pick <b className="text-text">Solana</b> as the withdrawal network.
          </span>
        </li>
        <li className={cx("flex gap-2", lowSol && "text-warn")}>
          <Fuel className={cx("mt-0.5 size-4 shrink-0", lowSol ? "text-warn" : "text-rift")} />
          <span>
            Also send a little <b className={lowSol ? "" : "text-text"}>SOL (about 0.01)</b> to pay network fees.{lowSol && " You don't have enough yet."}
            {data?.account && !data.account.registered && (
              <>
                {" "}
                To trade perps, make it <b className={lowSol ? "" : "text-text"}>about 0.015 SOL</b>: opening your Phoenix account locks about 0.0084 SOL as Solana account rent, once.
              </>
            )}
          </span>
        </li>
      </ul>

      <Button variant="primary" size="lg" className="w-full" onClick={onNext}>
        {data && data.walletUsdc > 0 ? "Next: put it to work" : "I've sent funds"} <ArrowRight className="size-4" />
      </Button>
      <p className="text-center text-[11px] text-faint">Balances refresh on their own. Transfers usually land within a few seconds.</p>
    </div>
  );
}

/** Step 2: perps need USDC moved into Phoenix; predictions trade straight from the wallet. */
function PutToWork({ onDone }: { onDone: () => void }) {
  const [dest, setDest] = useState<"perps" | "predictions">("perps");
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2.5">
        <DestCard active={dest === "perps"} onClick={() => setDest("perps")} icon={<CandlestickChart className="size-[18px]" />} title="Perps" subtitle="Phoenix" />
        <DestCard active={dest === "predictions"} onClick={() => setDest("predictions")} icon={<Vote className="size-[18px]" />} title="Predictions" subtitle="Jupiter" />
      </div>
      {dest === "perps" ? (
        <PhoenixTransfer mode="deposit" onDone={onDone} />
      ) : (
        <div className="space-y-4">
          <div className="rounded-2xl border border-bull/25 bg-bull-soft p-4 text-[14px]">
            <div className="flex items-center gap-2 font-semibold text-text">
              <CheckCircle2 className="size-4 text-bull" /> Nothing to move
            </div>
            <p className="mt-1.5 text-muted">
              Predictions pay straight from the USDC in your wallet through Jupiter. Pick a market, choose Yes or No, and sign. Minimum order is $5.
            </p>
          </div>
          <Link href="/explore#predictions" onClick={onDone} className="block">
            <Button variant="primary" size="lg" className="w-full">
              Browse predictions <ArrowRight className="size-4" />
            </Button>
          </Link>
          <p className="text-center text-[11px] text-faint">Not available in the US, South Korea or Australia.</p>
        </div>
      )}
    </div>
  );
}

function DestCard({ active, onClick, icon, title, subtitle }: { active: boolean; onClick: () => void; icon: ReactNode; title: string; subtitle: string }) {
  return (
    <button
      onClick={onClick}
      className={cx(
        "flex items-center gap-2.5 rounded-2xl border p-3 text-left transition",
        active ? "border-rift bg-rift-soft" : "border-line bg-surface-2/60 hover:border-rift/40",
      )}
    >
      <span className={cx("grid size-9 place-items-center rounded-xl", active ? "bg-rift text-white" : "bg-surface-3 text-muted")}>{icon}</span>
      <span>
        <span className="block text-[14px] font-semibold">{title}</span>
        <span className="block text-[12px] text-muted">via {subtitle}</span>
      </span>
    </button>
  );
}

/** Moves USDC between the wallet and Phoenix (perps collateral). */
function PhoenixTransfer({ mode, onDone }: { mode: "deposit" | "withdraw"; onDone: () => void }) {
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const { data, mutate } = useAccount();
  const { data: sol } = useSolBalance();
  const actions = usePhoenixActions();
  const toast = useToast();
  const acct = data?.account;
  const n = Number(amount);
  const max = mode === "deposit" ? (data?.walletUsdc ?? 0) : (acct?.withdrawable ?? 0);
  const valid = n > 0 && n <= max + 1e-9;
  const needsSetup = mode === "deposit" && Boolean(acct && !acct.registered);
  const solNeeded = needsSetup ? PHOENIX_SETUP_SOL : MIN_SOL_FOR_FEES;
  const lowSol = sol != null && sol < solNeeded;

  async function run() {
    try {
      if (mode === "deposit" && acct && !acct.registered) {
        setBusy("Registering your Phoenix account…");
        await actions.register();
      }
      setBusy(mode === "deposit" ? "Depositing…" : "Withdrawing…");
      const sig = mode === "deposit" ? await actions.deposit(n) : await actions.withdraw(n);
      toast({ tone: "success", text: `${mode === "deposit" ? "Deposited" : "Withdrew"} ${fmtUsd(n)} USDC`, href: solscanTx(sig), hrefLabel: "Tx" });
      setAmount("");
      await mutate();
      void globalMutate("/api/auth/me");
      onDone();
    } catch (e) {
      toast({ tone: "error", text: friendlyTxError(e) });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <Stat label="Wallet USDC" value={data ? fmtUsd(data.walletUsdc) : "…"} />
        <Stat label={mode === "deposit" ? "Phoenix collateral" : "Withdrawable"} value={acct ? fmtUsd(mode === "deposit" ? acct.crossCollateral : acct.withdrawable) : "…"} />
      </div>
      <div className="relative">
        <span className="num pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-2xl text-faint">$</span>
        <input
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))}
          placeholder="0"
          className={cx(inputCls, "num h-16 pl-9 text-3xl font-bold")}
        />
        <button onClick={() => setAmount(String(Math.floor(max * 100) / 100))} className="absolute right-3 top-1/2 -translate-y-1/2 rounded-lg bg-surface-3 px-2.5 py-1 text-xs font-semibold">
          Max
        </button>
      </div>
      {needsSetup && (
        <p className="flex gap-2 rounded-xl bg-rift-soft p-3 text-[13px] text-text">
          <Info className="mt-0.5 size-4 shrink-0 text-rift" />
          First deposit also creates your Phoenix trading account. Your wallet will ask you to sign twice. You stay in control of your funds.
        </p>
      )}
      {mode === "deposit" && data && data.walletUsdc <= 0 && (
        <p className="flex gap-2 rounded-xl bg-surface-2 p-3 text-[13px] text-muted">
          <Info className="mt-0.5 size-4 shrink-0 text-rift" />
          No USDC in your wallet yet. Send some to your address in step 1 first.
        </p>
      )}
      {lowSol && (
        <p className="flex gap-2 rounded-xl bg-warn/10 p-3 text-[13px] text-warn">
          <Fuel className="mt-0.5 size-4 shrink-0" />
          {needsSetup ? (
            <span>
              Opening your Phoenix account locks about 0.0084 SOL as Solana account rent, once. You need about {PHOENIX_SETUP_SOL} SOL in your wallet; you have {sol!.toFixed(4)}. Add about{" "}
              {(Math.ceil((PHOENIX_SETUP_SOL - sol!) * 1000) / 1000).toFixed(3)} SOL to continue.
            </span>
          ) : (
            "You need a little SOL (about 0.01) in your wallet to pay network fees."
          )}
        </p>
      )}
      <Button variant="primary" size="lg" className="w-full" disabled={!valid || !actions.ready || (needsSetup && lowSol)} loading={Boolean(busy)} onClick={() => void run()}>
        {busy ?? (
          <>
            {mode === "deposit" ? <ArrowDownToLine className="size-4" /> : <ArrowUpFromLine className="size-4" />}
            {mode === "deposit" ? "Deposit to Phoenix" : "Withdraw to wallet"}
          </>
        )}
      </Button>
      <p className="text-center text-[11px] text-faint">Collateral is held by the Phoenix protocol, not RIFT. Network fees are paid in SOL.</p>
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: "warn" }) {
  return (
    <div className={cx("rounded-2xl border bg-surface-2 px-3.5 py-3", tone === "warn" ? "border-warn/40" : "border-line")}>
      <div className="text-[12px] text-faint">{label}</div>
      <div className={cx("num mt-0.5 font-semibold", tone === "warn" && "text-warn")}>{value}</div>
    </div>
  );
}
