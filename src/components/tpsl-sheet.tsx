"use client";
import { useState } from "react";
import { X } from "lucide-react";
import { useSolana } from "./wallet";
import { Button, Sheet, cx, inputCls, useToast } from "./ui";
import { api } from "@/lib/client/api";
import { signAndSend, friendlyTxError } from "@/lib/client/tx";
import { estPnl, fmtPrice, fmtUsd, pnlColor } from "@/lib/format";
import type { SerializedIx } from "@/lib/phoenix/types";

export type ProtectionTarget = {
  id: string;
  market_id: string;
  direction: "long" | "short";
  size_base: number | null;
  entry_price: number | null;
  take_profit: number | null;
  stop_loss: number | null;
};

/** Edit (or clear) the take-profit and stop-loss of an open position. */
export function ProtectionSheet({
  trade,
  mark,
  liquidation,
  onClose,
  onSaved,
}: {
  trade: ProtectionTarget | null;
  mark: number | null | undefined;
  liquidation?: number | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  return (
    <Sheet open={Boolean(trade)} onClose={onClose} title={trade ? `${trade.market_id} TP / SL` : undefined}>
      {trade && <ProtectionForm key={trade.id} trade={trade} mark={mark ?? null} liquidation={liquidation ?? null} onDone={onSaved} />}
    </Sheet>
  );
}

const TP_STEPS = [0.05, 0.1, 0.25];
const SL_STEPS = [0.02, 0.05, 0.1];

function ProtectionForm({ trade, mark, liquidation, onDone }: { trade: ProtectionTarget; mark: number | null; liquidation: number | null; onDone: () => void }) {
  const { connection, publicKey, signTransaction } = useSolana();
  const toast = useToast();
  const [tp, setTp] = useState(trade.take_profit ? String(trade.take_profit) : "");
  const [sl, setSl] = useState(trade.stop_loss ? String(trade.stop_loss) : "");
  const [busy, setBusy] = useState(false);
  const long = trade.direction === "long";
  const ref = mark ?? trade.entry_price ?? 0;

  const tpN = tp ? Number(tp) : null;
  const slN = sl ? Number(sl) : null;
  const tpErr = tpN != null && mark && (long ? tpN <= mark : tpN >= mark) ? `Must be ${long ? "above" : "below"} ${fmtPrice(mark)}` : null;
  const slErr = slN != null && mark && (long ? slN >= mark : slN <= mark) ? `Must be ${long ? "below" : "above"} ${fmtPrice(mark)}` : null;
  const unchanged = (tpN ?? null) === (trade.take_profit ?? null) && (slN ?? null) === (trade.stop_loss ?? null);
  const nothing = tpN == null && slN == null && trade.take_profit == null && trade.stop_loss == null;

  // Move away from the current price: up for a long's TP, down for its SL; mirrored for shorts.
  const at = (move: number, kind: "tp" | "sl") => {
    const up = (kind === "tp") === long;
    return Number((ref * (up ? 1 + move : 1 - move)).toPrecision(6));
  };

  async function save() {
    if (!publicKey || !signTransaction) return toast({ tone: "error", text: "Connect your wallet first." });
    setBusy(true);
    try {
      const body = { tradeId: trade.id, takeProfit: tpN, stopLoss: slN };
      const { instructions } = await api<{ instructions: SerializedIx[] }>("/api/perps/tpsl", "POST", body);
      const signature = await signAndSend(connection, publicKey, signTransaction, instructions);
      await api("/api/perps/tpsl", "POST", { ...body, signature });
      toast({ tone: "success", text: tpN == null && slN == null ? "TP / SL removed" : "TP / SL updated" });
      onDone();
    } catch (e) {
      toast({ tone: "error", text: friendlyTxError(e) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5 px-5 pb-6 pt-1">
      <div className="grid grid-cols-3 gap-2 text-[12px]">
        <Stat k="Entry" v={fmtPrice(trade.entry_price)} />
        <Stat k="Mark" v={fmtPrice(mark)} />
        <Stat k="Liquidation" v={fmtPrice(liquidation)} />
      </div>

      <Level
        label="Take-profit"
        value={tp}
        onChange={setTp}
        error={tpErr}
        pnl={tpN != null && !tpErr ? estPnl(trade.direction, trade.size_base, trade.entry_price, tpN) : null}
        presets={TP_STEPS.map((m) => ({ label: `${long ? "+" : "−"}${m * 100}%`, value: at(m, "tp") }))}
      />
      <Level
        label="Stop-loss"
        value={sl}
        onChange={setSl}
        error={slErr}
        pnl={slN != null && !slErr ? estPnl(trade.direction, trade.size_base, trade.entry_price, slN) : null}
        presets={SL_STEPS.map((m) => ({ label: `${long ? "−" : "+"}${m * 100}%`, value: at(m, "sl") }))}
      />

      <Button variant="primary" size="lg" className="w-full" loading={busy} disabled={Boolean(tpErr || slErr) || unchanged || nothing} onClick={() => void save()}>
        {tpN == null && slN == null && !nothing ? "Remove TP / SL" : "Save"}
      </Button>
    </div>
  );
}

function Level({
  label,
  value,
  onChange,
  error,
  pnl,
  presets,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  error: string | null;
  pnl: number | null;
  presets: { label: string; value: number }[];
}) {
  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between text-[13px]">
        <span className="font-medium text-muted">{label}</span>
        {error ? (
          <span className="text-bear">{error}</span>
        ) : pnl != null ? (
          <span className={cx("num", pnlColor(pnl))}>{fmtUsd(pnl, { sign: true })} at this price</span>
        ) : null}
      </div>
      <div className="relative">
        <input
          inputMode="decimal"
          value={value}
          onChange={(e) => onChange(e.target.value.replace(/[^0-9.]/g, ""))}
          placeholder="Not set"
          className={cx(inputCls, "num pr-10", error && "border-bear/60")}
        />
        {value && (
          <button onClick={() => onChange("")} aria-label={`Clear ${label}`} className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-1.5 text-faint hover:text-text">
            <X className="size-4" />
          </button>
        )}
      </div>
      <div className="mt-2 flex gap-2">
        {presets.map((p) => (
          <button key={p.label} onClick={() => onChange(String(p.value))} className="num flex-1 rounded-xl bg-surface-2 py-1.5 text-[12px] font-semibold text-muted hover:text-text">
            {p.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function Stat({ k, v }: { k: string; v: string }) {
  return (
    <div className="rounded-xl bg-surface-2 px-3 py-2">
      <div className="text-faint">{k}</div>
      <div className="num mt-0.5 font-semibold">{v}</div>
    </div>
  );
}
