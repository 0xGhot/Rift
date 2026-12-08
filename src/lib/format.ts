export function fmtUsd(n: number | null | undefined, opts: { compact?: boolean; sign?: boolean; decimals?: number } = {}) {
  if (n == null || !Number.isFinite(n)) return "—";
  const abs = Math.abs(n);
  const decimals = opts.decimals ?? (abs >= 1000 ? 0 : 2);
  // No sign on amounts that round to zero ("−$0.00" reads as a loss).
  if (abs < 0.5 * 10 ** -decimals) n = 0;
  const sign = opts.sign ? (n > 0 ? "+" : n < 0 ? "−" : "") : n < 0 ? "−" : "";
  if (opts.compact && abs >= 1000) return `${sign}$${compact(abs)}`;
  return `${sign}$${abs.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;
}

export function compact(n: number) {
  const abs = Math.abs(n);
  if (abs >= 1e12) return `${(n / 1e12).toFixed(2)}T`;
  if (abs >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${(n / 1e3).toFixed(abs >= 1e5 ? 0 : 1)}K`;
  if (Number.isInteger(n)) return String(n); // counts stay whole: 3 likes, not 3.00
  return n.toFixed(abs < 10 ? 2 : 0);
}

/** Compact price for tight labels: whole dollars above $1k, otherwise adaptive. */
export function fmtPriceShort(n: number | null | undefined) {
  if (n != null && Math.abs(n) >= 1000) return `$${Math.round(n).toLocaleString("en-US")}`;
  return fmtPrice(n);
}

/** Price with precision that adapts to magnitude (BTC vs. sub-cent tokens). */
export function fmtPrice(n: number | null | undefined) {
  if (n == null || !Number.isFinite(n)) return "—";
  const abs = Math.abs(n);
  const d = abs >= 1000 ? 2 : abs >= 1 ? 3 : abs >= 0.01 ? 5 : 7;
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: Math.min(d, 2), maximumFractionDigits: d })}`;
}

export function fmtPct(n: number | null | undefined, opts: { sign?: boolean; decimals?: number } = {}) {
  if (n == null || !Number.isFinite(n)) return "—";
  const v = n * 100;
  const sign = opts.sign && v > 0 ? "+" : v < 0 ? "−" : "";
  return `${sign}${Math.abs(v).toFixed(opts.decimals ?? (Math.abs(v) < 10 ? 2 : 1))}%`;
}

export function timeAgo(iso: string | number) {
  const t = typeof iso === "number" ? iso : Date.parse(iso);
  const s = Math.max(1, Math.floor((Date.now() - t) / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d}d`;
  const mo = Math.floor(d / 30);
  if (mo < 12) return `${mo}mo`;
  return `${Math.floor(mo / 12)}y`;
}

export function shortAddr(a: string, n = 4) {
  return a.length > n * 2 + 1 ? `${a.slice(0, n)}…${a.slice(-n)}` : a;
}

export function pnlColor(n: number | null | undefined) {
  if (n == null || !Number.isFinite(n) || Math.abs(n) < 0.005) return "text-muted";
  return n > 0 ? "text-bull" : "text-bear";
}

export const solscanTx = (sig: string) => `https://solscan.io/tx/${sig}`;

/** Unrealized PnL estimate from a live mark price. Labelled "est." in the UI. */
export function estPnl(direction: "long" | "short", sizeBase: number | null, entry: number | null, mark: number | null | undefined) {
  if (sizeBase == null || entry == null || mark == null) return null;
  return (direction === "long" ? 1 : -1) * sizeBase * (mark - entry);
}
