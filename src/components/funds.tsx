"use client";
import { useState } from "react";
import { useSolana } from "./wallet";
import { mutate as globalMutate } from "swr";
import { ArrowDownToLine, ArrowUpFromLine, Info } from "lucide-react";
import { Sheet, Button, Segmented, inputCls, useToast, cx } from "./ui";
import { useAccount } from "./shell";
import { api } from "@/lib/client/api";
import { buildTx, signAndSend, toBase64, friendlyTxError } from "@/lib/client/tx";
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
    await connection.confirmTransaction(signature, "confirmed");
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

export function FundsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [mode, setMode] = useState<"deposit" | "withdraw">("deposit");
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const { data, mutate } = useAccount();
  const actions = usePhoenixActions();
  const toast = useToast();
  const acct = data?.account;
  const n = Number(amount);
  const max = mode === "deposit" ? (data?.walletUsdc ?? 0) : (acct?.withdrawable ?? 0);
  const valid = n > 0 && n <= max + 1e-9;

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
      onClose();
    } catch (e) {
      toast({ tone: "error", text: friendlyTxError(e) });
    } finally {
      setBusy(null);
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title="Funds">
      <div className="space-y-5 px-5 pb-6 pt-2">
        <Segmented
          value={mode}
          onChange={(m) => {
            setMode(m);
            setAmount("");
          }}
          items={[
            { value: "deposit", label: "Deposit" },
            { value: "withdraw", label: "Withdraw" },
          ]}
        />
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
        {acct && !acct.registered && mode === "deposit" && (
          <p className="flex gap-2 rounded-xl bg-rift-soft p-3 text-[13px] text-text">
            <Info className="mt-0.5 size-4 shrink-0 text-rift" />
            First deposit also creates your Phoenix trading account. Your wallet will ask you to sign twice. You stay in control of your funds.
          </p>
        )}
        <Button variant="primary" size="lg" className="w-full" disabled={!valid || !actions.ready} loading={Boolean(busy)} onClick={() => void run()}>
          {busy ?? (
            <>
              {mode === "deposit" ? <ArrowDownToLine className="size-4" /> : <ArrowUpFromLine className="size-4" />}
              {mode === "deposit" ? "Deposit to Phoenix" : "Withdraw to wallet"}
            </>
          )}
        </Button>
        <p className="text-center text-[11px] text-faint">Collateral is held by the Phoenix protocol, not RIFT. Network fees are paid in SOL.</p>
      </div>
    </Sheet>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-line bg-surface-2 px-3.5 py-3">
      <div className="text-[12px] text-faint">{label}</div>
      <div className="num mt-0.5 font-semibold">{value}</div>
    </div>
  );
}
