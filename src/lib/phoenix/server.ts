import "server-only";
import { createPhoenixClient, type PhoenixClient } from "@ellipsis-labs/rise";
import { serverEnv } from "@/lib/server/env";
import { HttpError } from "@/lib/server/http";
import type { SerializedIx, PerpMarket, Candle, PhoenixPositionSummary, TraderAccountStatus } from "./types";

/**
 * Phoenix perpetuals integration (https://docs.phoenix.trade).
 * Only documented REST endpoints and Rise SDK builders are used here.
 * Every transaction is built server-side as unsigned instructions; the user's
 * wallet signs in the browser. RIFT never holds user keys or funds.
 */

const TIMEOUT_MS = 12_000;

async function phoenixFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const url = `${serverEnv.phoenixApiUrl()}${path}`;
  let res: Response;
  try {
    res = await fetch(url, {
      ...init,
      headers: { "content-type": "application/json", accept: "application/json", ...(init?.headers || {}) },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch {
    throw new HttpError(503, "Phoenix is unreachable right now. Try again in a moment.", "provider_unavailable");
  }
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    /* non-JSON */
  }
  if (!res.ok) {
    const msg = (body as { error?: string } | null)?.error || `Phoenix request failed (${res.status})`;
    if (res.status === 429) throw new HttpError(503, "Phoenix is rate limiting requests. Try again shortly.", "provider_rate_limited");
    if (res.status === 404) throw new HttpError(404, msg, "not_found");
    throw new HttpError(res.status >= 500 ? 503 : 400, msg, "provider_error");
  }
  return body as T;
}

// --------------------------------------------------------------------------
// Market data (cached briefly in memory)
// --------------------------------------------------------------------------

type RawMarketConfig = {
  symbol: string;
  marketStatus: string;
  takerFee: number;
  makerFee: number;
  isolatedOnly: boolean;
  baseLotsDecimals: number;
  leverageTiers: { maxLeverage: number; maxSizeBaseLots: number }[];
  /** Maintenance margin as a share of initial margin, in bps. */
  riskFactors?: { maintenanceBps?: number } | null;
  metadata?: {
    name?: string | null;
    description?: string | null;
    logoUri?: string | null;
    classifications?: string[] | null;
  } | null;
  commodityMetadata?: { isCommodity?: boolean; status?: string; isAfterHours?: boolean } | null;
  fundingIntervalSeconds: number;
};

type RawStats = {
  symbol: string;
  timestamp_ms: string;
  mark_price: number;
  oracle_price: number;
  prev_day_mark_price: number;
  open_interest: number;
  day_volume_usd: number;
  current_funding_rate: number;
  eight_hour_funding_rate: number;
  annualized_funding_rate: number;
  market_cap?: number | null;
};

let configCache: { at: number; data: RawMarketConfig[] } | null = null;
let statsCache: { at: number; data: Map<string, RawStats> } | null = null;

async function getConfigs(): Promise<RawMarketConfig[]> {
  if (configCache && Date.now() - configCache.at < 60_000) return configCache.data;
  const data = await phoenixFetch<RawMarketConfig[]>("/v1/view/exchange/markets");
  configCache = { at: Date.now(), data };
  return data;
}

async function getStats(): Promise<Map<string, RawStats>> {
  if (statsCache && Date.now() - statsCache.at < 3_000) return statsCache.data;
  const body = await phoenixFetch<{ markets: RawStats[] }>("/v1/markets/stats/latest");
  const map = new Map(body.markets.map((m) => [m.symbol, m]));
  statsCache = { at: Date.now(), data: map };
  return map;
}

function classify(c: RawMarketConfig): PerpMarket["category"] {
  const cls = (c.metadata?.classifications || []).map((s) => s.toLowerCase());
  if (cls.includes("fx")) return "fx";
  if (cls.some((s) => ["equity", "equities", "stock", "stocks", "etf", "index"].includes(s))) return "stocks";
  if (c.commodityMetadata?.isCommodity) {
    if (cls.some((s) => ["commodity", "commodities", "metal", "metals", "energy"].includes(s))) return "commodities";
    return "stocks";
  }
  return "crypto";
}

function toMarket(c: RawMarketConfig, s: RawStats | undefined): PerpMarket {
  const maxLeverage = Math.max(1, ...c.leverageTiers.map((t) => t.maxLeverage));
  const mark = s?.mark_price ?? null;
  const prev = s?.prev_day_mark_price ?? null;
  return {
    symbol: c.symbol,
    name: c.metadata?.name || c.symbol,
    description: c.metadata?.description || null,
    logoUri: c.metadata?.logoUri || null,
    category: classify(c),
    featured: (c.metadata?.classifications || []).includes("featured"),
    status: c.marketStatus,
    afterHours: Boolean(c.commodityMetadata?.isAfterHours),
    maxLeverage,
    // Initial margin is 1/maxLeverage of notional; maintenance is a fixed share of that.
    maintenanceMarginRate: c.riskFactors?.maintenanceBps != null ? c.riskFactors.maintenanceBps / 10_000 / maxLeverage : null,
    isolatedOnly: c.isolatedOnly,
    takerFee: c.takerFee,
    makerFee: c.makerFee,
    fundingIntervalSeconds: c.fundingIntervalSeconds,
    markPrice: mark,
    oraclePrice: s?.oracle_price ?? null,
    change24h: mark != null && prev ? (mark - prev) / prev : null,
    openInterestBase: s?.open_interest ?? null,
    openInterestUsd: s && mark != null ? s.open_interest * mark : null,
    volume24hUsd: s?.day_volume_usd ?? null,
    fundingRate: s?.current_funding_rate ?? null,
    fundingRate8h: s?.eight_hour_funding_rate ?? null,
    fundingRateAnnual: s?.annualized_funding_rate ?? null,
    statsAt: s ? Number(s.timestamp_ms) : null,
  };
}

export async function listPerpMarkets(): Promise<PerpMarket[]> {
  const [configs, stats] = await Promise.all([getConfigs(), getStats()]);
  return configs
    .filter((c) => c.marketStatus === "active" || c.marketStatus === "postOnly")
    .map((c) => toMarket(c, stats.get(c.symbol)))
    .sort((a, b) => (b.volume24hUsd ?? 0) - (a.volume24hUsd ?? 0));
}

export async function getPerpMarket(symbol: string): Promise<PerpMarket> {
  const sym = normalizeSymbol(symbol);
  const [configs, stats] = await Promise.all([getConfigs(), getStats()]);
  const c = configs.find((m) => m.symbol === sym);
  if (!c) throw new HttpError(404, `Market ${sym} is not listed on Phoenix.`, "not_found");
  return toMarket(c, stats.get(sym));
}

export async function getMarkPrices(): Promise<Record<string, number>> {
  const stats = await getStats();
  const out: Record<string, number> = {};
  for (const [sym, s] of stats) out[sym] = s.mark_price;
  return out;
}

/** Current mark and the mark 24h ago, per market. */
export async function getDayMarks(): Promise<Record<string, { mark: number; prevDay: number | null }>> {
  const stats = await getStats();
  const out: Record<string, { mark: number; prevDay: number | null }> = {};
  for (const [sym, s] of stats) out[sym] = { mark: s.mark_price, prevDay: s.prev_day_mark_price || null };
  return out;
}

export function normalizeSymbol(symbol: string) {
  const s = symbol.toUpperCase().replace(/-PERP$/, "");
  if (!/^[A-Z0-9]{1,20}$/.test(s)) throw new HttpError(400, "Invalid market symbol.");
  return s;
}

const TIMEFRAMES = ["1m", "5m", "15m", "30m", "1h", "4h", "1d"] as const;
export type Timeframe = (typeof TIMEFRAMES)[number];
export function isTimeframe(t: string): t is Timeframe {
  return (TIMEFRAMES as readonly string[]).includes(t);
}

export async function getCandles(symbol: string, timeframe: Timeframe, startMs: number, endMs: number): Promise<Candle[]> {
  const sym = normalizeSymbol(symbol);
  const q = new URLSearchParams({ timeframe, startTime: String(startMs), endTime: String(endMs), limit: "2500" });
  const rows = await phoenixFetch<{ time: number; open: number; high: number; low: number; close: number; volume?: number }[]>(
    `/v1/candles/${sym}?${q}`,
  );
  return rows.map((r) => ({ time: r.time, open: r.open, high: r.high, low: r.low, close: r.close, volume: r.volume ?? 0 }));
}

// --------------------------------------------------------------------------
// Trader account + positions
// --------------------------------------------------------------------------

/** Phoenix amounts arrive as plain numbers/strings or as `{ value, decimals, ui }` objects. */
type RawAmount = string | number | { value?: number | string; decimals?: number; ui?: string } | null | undefined;

/** Reads any Phoenix amount shape as a number (NaN when absent or unreadable). */
function amt(v: RawAmount): number {
  if (v == null) return NaN;
  if (typeof v === "number") return v;
  if (typeof v === "string") return Number(v);
  if (v.ui != null) return Number(v.ui);
  if (v.value != null) return Number(v.value) / 10 ** (v.decimals ?? 0);
  return NaN;
}
const firstFinite = (...xs: number[]) => xs.find((x) => Number.isFinite(x)) ?? 0;

type RawTraderState = {
  snapshot: {
    subaccounts: {
      subaccountIndex: number;
      /** Quote atoms (1e6 = $1). */
      collateral: string;
      margin?: {
        effectiveCollateral?: RawAmount;
        withdrawableQuoteCollateral?: RawAmount;
        unrealizedPnl?: RawAmount;
        portfolioValue?: RawAmount;
        positions?: Record<string, { liquidationPrice?: RawAmount; positionValue?: RawAmount }>;
      };
      positions?: { symbol?: string; marketSymbol?: string; basePositionLots?: string; entryPriceUsd?: string; entryPriceTicks?: string }[];
    }[];
  };
};

export async function getTraderAccount(wallet: string): Promise<TraderAccountStatus> {
  const state = await phoenixFetch<RawTraderState>(`/v1/trader/state/${wallet}?traderPdaIndex=0`);
  const subs = state.snapshot?.subaccounts || [];
  const registered = subs.length > 0;
  let collateral = 0;
  let withdrawable = 0;
  let unrealizedPnl = 0;
  let portfolioValue = 0;
  const liquidationPrices: Record<string, number> = {};
  for (const s of subs) {
    const m = s.margin || {};
    const raw = Number(s.collateral) / 1e6;
    portfolioValue += firstFinite(amt(m.portfolioValue), raw);
    unrealizedPnl += firstFinite(amt(m.unrealizedPnl));
    if (s.subaccountIndex === 0) {
      collateral = firstFinite(amt(m.effectiveCollateral), raw);
      withdrawable = firstFinite(amt(m.withdrawableQuoteCollateral));
    }
    for (const [sym, p] of Object.entries(m.positions || {})) {
      const lp = amt(p.liquidationPrice);
      if (Number.isFinite(lp) && lp > 0) liquidationPrices[sym] = lp;
    }
  }
  return {
    registered,
    crossCollateral: collateral,
    withdrawable,
    unrealizedPnl,
    portfolioValue,
    liquidationPrices,
  };
}

export async function getPositions(wallet: string, status: "open" | "closed", maxPages = 5): Promise<PhoenixPositionSummary[]> {
  const out: PhoenixPositionSummary[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < maxPages; page++) {
    const q = new URLSearchParams({ traderPdaIndex: "0", status, limit: "50" });
    if (cursor) q.set("cursor", cursor);
    const body = await phoenixFetch<{ data: PhoenixPositionSummary[]; hasMore: boolean; nextCursor?: string | null }>(
      `/v1/users/${wallet}/positions?${q}`,
    );
    out.push(...body.data);
    if (!body.hasMore || !body.nextCursor) break;
    cursor = body.nextCursor;
  }
  return out;
}

type RawTradeV2 = {
  marketSymbol: string;
  signature?: string | null;
  price: string;
  baseLotsDelta: string;
  fees: string;
  realizedPnl: string;
  timestamp: string;
  subaccountIndex: number;
};

export async function getRecentTrades(wallet: string, symbol: string): Promise<RawTradeV2[]> {
  const q = new URLSearchParams({ market_symbol: normalizeSymbol(symbol), trader_pda_index: "0", limit: "50" });
  const body = await phoenixFetch<{ data: RawTradeV2[] }>(`/v1/users/${wallet}/trades_v2?${q}`);
  return body.data;
}

// --------------------------------------------------------------------------
// Transaction builders
// --------------------------------------------------------------------------

type ApiIx = { programId: string; keys: { pubkey: string; isSigner: boolean; isWritable: boolean }[]; data: number[] };

function fromApiIx(ix: ApiIx): SerializedIx {
  return {
    programId: ix.programId,
    keys: ix.keys,
    data: Buffer.from(Uint8Array.from(ix.data)).toString("base64"),
  };
}

type KitIx = { programAddress: string; accounts?: readonly { address: string; role: number }[]; data?: Uint8Array };

function fromKitIx(ix: KitIx): SerializedIx {
  // @solana/kit AccountRole: 0 readonly, 1 writable, 2 readonly signer, 3 writable signer
  return {
    programId: ix.programAddress,
    keys: (ix.accounts || []).map((a) => ({ pubkey: a.address, isSigner: a.role >= 2, isWritable: a.role === 1 || a.role === 3 })),
    data: Buffer.from(ix.data || new Uint8Array()).toString("base64"),
  };
}

let sdkClient: PhoenixClient | null = null;
function sdk(): PhoenixClient {
  if (!sdkClient) {
    sdkClient = createPhoenixClient({
      apiUrl: serverEnv.phoenixApiUrl(),
      rpcUrl: serverEnv.solanaRpcUrl(),
      ws: false,
      exchangeMetadata: { stream: false },
    });
  }
  return sdkClient;
}

// Position slots in the cross-margin trader account. Rent scales with it: 32 (Phoenix's minimum)
// locks ~0.0084 SOL, the default 128 locks ~0.0279 SOL. RIFT opens isolated positions, which live in
// their own child accounts, so the parent never needs more than a handful of slots.
const REGISTER_MAX_POSITIONS = 32;

/** Step 1 of onboarding: register the trader account (Phoenix co-signs on submit). */
export async function buildRegisterIxs(wallet: string): Promise<SerializedIx[]> {
  const body = await phoenixFetch<{ instructions: ApiIx[] }>("/v1/exchange/build-register-ixs", {
    method: "POST",
    body: JSON.stringify({ traderAuthority: wallet, txFeePayer: wallet, maxPositions: REGISTER_MAX_POSITIONS }),
  });
  return body.instructions.map(fromApiIx);
}

export async function sendRegisterTx(wallet: string, base64Tx: string): Promise<{ signature: string }> {
  return phoenixFetch<{ signature: string }>("/v1/exchange/send-register-ixs", {
    method: "POST",
    body: JSON.stringify({
      transaction: base64Tx,
      traderAuthority: wallet,
      txFeePayer: wallet,
      maxPositions: REGISTER_MAX_POSITIONS,
      traderPdaIndex: 0,
      traderSubaccountIndex: 0,
    }),
  });
}

export async function buildDepositIxs(wallet: string, usdc: number): Promise<SerializedIx[]> {
  const amount = BigInt(Math.round(usdc * 1_000_000));
  if (amount <= BigInt(0)) throw new HttpError(400, "Deposit amount must be greater than zero.");
  const r = await sdk().ixs.buildDepositIxs({ authority: wallet as never, amount, traderPdaIndex: 0, traderSubaccountIndex: 0 });
  return r.instructions.map((ix) => fromKitIx(ix as unknown as KitIx));
}

export async function buildWithdrawIxs(wallet: string, usdc: number): Promise<SerializedIx[]> {
  const amount = BigInt(Math.round(usdc * 1_000_000));
  if (amount <= BigInt(0)) throw new HttpError(400, "Withdraw amount must be greater than zero.");
  const r = await sdk().ixs.buildWithdrawIxs({ authority: wallet as never, amount, traderPdaIndex: 0, traderSubaccountIndex: 0 });
  return r.instructions.map((ix) => fromKitIx(ix as unknown as KitIx));
}

function builderFields() {
  const authority = serverEnv.phoenixBuilderAuthority();
  const collector = serverEnv.phoenixBuilderFeeCollector();
  return authority && collector ? { flightBuilderAuthority: authority, flightFeeCollectorTrader: collector } : {};
}

export type OpenOrderInput = {
  wallet: string;
  symbol: string;
  direction: "long" | "short";
  collateralUsd: number;
  leverage: number;
  takeProfit?: number | null;
  stopLoss?: number | null;
};

export type OpenOrderBuild = {
  instructions: SerializedIx[];
  quantity: number;
  notionalUsd: number;
  markPrice: number;
  estimatedLiquidationPrice: number | null;
  estimatedFeeUsd: number;
};

/** Isolated-margin market order: moves collateral from the cross account into an isolated subaccount. */
/**
 * Isolated position liquidation price: where equity (margin + PnL) falls to maintenance margin.
 * Long: P·(1 − m/N) / (1 − r). Short: P·(1 + m/N) / (1 + r).
 */
function estimateLiquidation(direction: "long" | "short", entry: number, margin: number, notional: number, mmRate: number | null) {
  if (mmRate == null || !(notional > 0) || !(entry > 0)) return null;
  const k = margin / notional;
  const p = direction === "long" ? (entry * (1 - k)) / (1 - mmRate) : (entry * (1 + k)) / (1 + mmRate);
  return p > 0 && Number.isFinite(p) ? p : null;
}

// How far past the trigger a TP/SL may fill. Stops get more room so they still close in fast moves.
const TP_EXEC_SLIPPAGE = 0.01;
const SL_EXEC_SLIPPAGE = 0.03;

type Trigger = { side: "buy" | "sell"; orderKind: "ioc"; triggerPrice: number; executionPrice: number };

/**
 * Full-position TP/SL as Phoenix's greater/less triggers. Both close the position (sell a long, buy
 * a short) and fire as IOC orders, so each carries the worst fill price allowed once triggered.
 * For a long, take-profit is the greater trigger; for a short, the less one.
 */
function protectionTriggers(direction: "long" | "short", takeProfit: number | null, stopLoss: number | null) {
  if (takeProfit == null && stopLoss == null) return null;
  const long = direction === "long";
  const side = long ? "sell" : "buy";
  const make = (price: number, slip: number): Trigger => ({
    side,
    orderKind: "ioc",
    triggerPrice: price,
    executionPrice: Number((long ? price * (1 - slip) : price * (1 + slip)).toPrecision(8)),
  });
  const tp = takeProfit != null ? make(takeProfit, TP_EXEC_SLIPPAGE) : null;
  const sl = stopLoss != null ? make(stopLoss, SL_EXEC_SLIPPAGE) : null;
  return {
    ...((long ? tp : sl) ? { greaterTrigger: (long ? tp : sl)! } : {}),
    ...((long ? sl : tp) ? { lessTrigger: (long ? sl : tp)! } : {}),
  };
}

type RawTrigger = { triggerPriceTicks?: string };
type RawPositionRow = {
  symbol?: string;
  basePositionLots?: string;
  entryPriceTicks?: string;
  entryPriceUsd?: string;
  conditionalTakeProfitTriggers?: { conditionalTakeProfitId: string; trigger: RawTrigger; status?: string }[];
  conditionalStopLossTriggers?: { conditionalStopLossId: string; trigger: RawTrigger; status?: string }[];
};

export type PositionProtection = {
  subaccountIndex: number;
  takeProfit: number | null;
  stopLoss: number | null;
  /** Live conditional orders on the position, to cancel before placing new ones. */
  existing: { index: number; direction: "greater_than" | "less_than" }[];
};

/** Reads a position's sub-account and its live TP/SL from Phoenix's trader state. */
export async function getPositionProtection(wallet: string, symbol: string, direction: "long" | "short"): Promise<PositionProtection | null> {
  const sym = normalizeSymbol(symbol);
  const state = await phoenixFetch<RawTraderState>(`/v1/trader/state/${wallet}?traderPdaIndex=0`);
  for (const sub of state.snapshot?.subaccounts || []) {
    for (const row of (sub.positions || []) as RawPositionRow[]) {
      if (normalizeSymbol(row.symbol || "") !== sym) continue;
      const lots = Number(row.basePositionLots || 0);
      if (!lots || (lots > 0) !== (direction === "long")) continue;
      const usdPerTick = Number(row.entryPriceUsd) / Number(row.entryPriceTicks);
      const price = (t: RawTrigger) => {
        const v = Number(t.triggerPriceTicks) * usdPerTick;
        return Number.isFinite(v) && v > 0 ? Number(v.toPrecision(10)) : null;
      };
      const live = (st?: string) => !st || !/cancel|execut|fill|expire/i.test(st);
      const tps = (row.conditionalTakeProfitTriggers || []).filter((t) => live(t.status));
      const sls = (row.conditionalStopLossTriggers || []).filter((t) => live(t.status));
      const long = direction === "long";
      const existing: PositionProtection["existing"] = [];
      for (const t of tps) existing.push({ index: Number(t.conditionalTakeProfitId), direction: long ? "greater_than" : "less_than" });
      for (const t of sls) existing.push({ index: Number(t.conditionalStopLossId), direction: long ? "less_than" : "greater_than" });
      return {
        subaccountIndex: sub.subaccountIndex,
        takeProfit: tps[0] ? price(tps[0].trigger) : null,
        stopLoss: sls[0] ? price(sls[0].trigger) : null,
        existing,
      };
    }
  }
  return null;
}

/**
 * Replaces a position's TP/SL in one transaction: cancels the live conditional orders, then places
 * the new full-position triggers. Passing neither price just removes them.
 */
export async function buildSetProtection(
  wallet: string,
  symbol: string,
  direction: "long" | "short",
  takeProfit: number | null,
  stopLoss: number | null,
): Promise<SerializedIx[]> {
  const sym = normalizeSymbol(symbol);
  const pos = await getPositionProtection(wallet, sym, direction);
  if (!pos) throw new HttpError(404, "Phoenix doesn't show this position as open.");
  const base = { authority: wallet, traderPdaIndex: 0, traderSubaccountIndex: pos.subaccountIndex, isIsolated: pos.subaccountIndex > 0, symbol: sym };
  const out: SerializedIx[] = [];
  const seen = new Set<string>();
  for (const c of pos.existing) {
    const key = `${c.index}:${c.direction}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (!Number.isInteger(c.index) || c.index < 1 || c.index > 191) {
      throw new HttpError(409, "Couldn't read this position's current TP/SL. Manage it on Phoenix for now.");
    }
    const ixs = await phoenixFetch<ApiIx[] | { instructions: ApiIx[] }>("/v1/ix/cancel-conditional-order", {
      method: "POST",
      body: JSON.stringify({ ...base, conditionalOrderIndex: c.index, executionDirection: c.direction }),
    });
    out.push(...(Array.isArray(ixs) ? ixs : ixs.instructions).map(fromApiIx));
  }
  const protection = protectionTriggers(direction, takeProfit, stopLoss);
  if (protection) {
    const ixs = await phoenixFetch<ApiIx[] | { instructions: ApiIx[] }>("/v1/ix/place-position-conditional-order", {
      method: "POST",
      body: JSON.stringify({ ...base, sizePercent: 100, ...protection }),
    });
    out.push(...(Array.isArray(ixs) ? ixs : ixs.instructions).map(fromApiIx));
  }
  if (!out.length) throw new HttpError(400, "Nothing to change.");
  return out;
}

export async function buildOpenOrder(input: OpenOrderInput): Promise<OpenOrderBuild> {
  const market = await getPerpMarket(input.symbol);
  if (market.status !== "active") throw new HttpError(400, `${market.symbol} is not accepting market orders right now.`);
  if (!market.markPrice) throw new HttpError(503, "No live price for this market right now.");
  if (input.leverage < 1 || input.leverage > market.maxLeverage) {
    throw new HttpError(400, `Leverage must be between 1x and ${market.maxLeverage}x for ${market.symbol}.`);
  }
  const notionalUsd = input.collateralUsd * input.leverage;
  const quantity = Number((notionalUsd / market.markPrice).toPrecision(8));
  if (input.takeProfit != null) {
    const ok = input.direction === "long" ? input.takeProfit > market.markPrice : input.takeProfit < market.markPrice;
    if (!ok) throw new HttpError(400, "Take-profit must be above the price for longs and below it for shorts.");
  }
  if (input.stopLoss != null) {
    const ok = input.direction === "long" ? input.stopLoss < market.markPrice : input.stopLoss > market.markPrice;
    if (!ok) throw new HttpError(400, "Stop-loss must be below the price for longs and above it for shorts.");
  }
  const protection = protectionTriggers(input.direction, input.takeProfit ?? null, input.stopLoss ?? null);

  const body = await phoenixFetch<ApiIx[] | { instructions: ApiIx[]; estimatedLiquidationPriceUsd?: number | null }>(
    "/v1/ix/place-isolated-market-order-enhanced",
    {
      method: "POST",
      body: JSON.stringify({
        authority: input.wallet,
        symbol: market.symbol,
        side: input.direction === "long" ? "buy" : "sell",
        quantity,
        transferAmount: Math.round(input.collateralUsd * 1_000_000),
        targetLeverage: input.leverage,
        ...(protection ? { sizePercent: 100, ...protection } : {}),
        ...builderFields(),
      }),
    },
  );
  const ixs = Array.isArray(body) ? body : body.instructions;
  const builderBps = serverEnv.phoenixBuilderAuthority() ? serverEnv.phoenixBuilderFeeBps() : 0;
  const feeUsd = notionalUsd * market.takerFee + (notionalUsd * builderBps) / 10_000;
  // Phoenix stopped returning its estimate; fall back to the isolated-margin formula.
  const liq =
    (Array.isArray(body) ? null : (body.estimatedLiquidationPriceUsd ?? null)) ??
    estimateLiquidation(input.direction, market.markPrice, input.collateralUsd - feeUsd, notionalUsd, market.maintenanceMarginRate);
  return {
    instructions: ixs.map(fromApiIx),
    quantity,
    notionalUsd,
    markPrice: market.markPrice,
    estimatedLiquidationPrice: liq,
    estimatedFeeUsd: feeUsd,
  };
}

/** Close (or reduce) an isolated position with a reduce-only market order on the opposite side. */
export async function buildCloseOrder(wallet: string, symbol: string, direction: "long" | "short", quantity: number) {
  const sym = normalizeSymbol(symbol);
  if (!(quantity > 0)) throw new HttpError(400, "Nothing to close.");
  const body = await phoenixFetch<ApiIx[] | { instructions: ApiIx[] }>("/v1/ix/place-isolated-market-order", {
    method: "POST",
    body: JSON.stringify({
      authority: wallet,
      symbol: sym,
      side: direction === "long" ? "sell" : "buy",
      quantity,
      isReduceOnly: true,
      ...builderFields(),
    }),
  });
  const ixs = Array.isArray(body) ? body : body.instructions;
  return ixs.map(fromApiIx);
}

export const PHOENIX_PROGRAM_ID = "EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih";
