import "server-only";
import { serverEnv } from "@/lib/server/env";
import { HttpError } from "@/lib/server/http";
import type {
  PredictionEvent,
  PredictionMarket,
  PredictionOrderBuild,
  PredictionPosition,
  PredictionStatus,
  ProbabilityPoint,
} from "./types";

/**
 * Jupiter Prediction Market API (https://developers.jup.ag/docs/prediction).
 * Field names and units follow Jupiter's OpenAPI spec (prediction.yaml):
 * USD amounts are micro-USD (1,000,000 = $1) unless noted. Reads work without
 * an API key at a low rate limit; set JUPITER_API_KEY for production limits.
 * The key, when set, stays on the server.
 */

/** Jupiter's prediction program; every order, sell and claim transaction invokes it. */
export const JUPITER_PREDICTION_PROGRAM_ID = "3ZZuTbwC6aJbvteyVxXUS7gtFYdf7AuXeitx6VyvjvUp";
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const MIN_ORDER_USD = 5;
const MICRO = 1_000_000;

export const PREDICTION_CATEGORIES = [
  "crypto",
  "politics",
  "sports",
  "economics",
  "finance",
  "tech",
  "culture",
  "esports",
  "climate & science",
  "weather",
  "mentions",
] as const;

type JupError = { type?: string; message?: string; code?: string };

async function jupFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const key = serverEnv.jupiterApiKey();
  let res: Response;
  try {
    res = await fetch(`${serverEnv.jupiterPredictionUrl()}${path}`, {
      ...init,
      headers: {
        accept: "application/json",
        ...(init?.body ? { "content-type": "application/json" } : {}),
        ...(key ? { "x-api-key": key } : {}),
        ...(init?.headers || {}),
      },
      signal: AbortSignal.timeout(15_000),
      cache: "no-store",
    });
  } catch {
    throw new HttpError(503, "Prediction markets are unreachable right now. Try again shortly.", "provider_unavailable");
  }
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    /* non-JSON error page */
  }
  if (!res.ok) {
    const e = (body || {}) as JupError;
    if (res.status === 404) throw new HttpError(404, "Prediction market not found.", "not_found");
    if (res.status === 429) throw new HttpError(503, "Prediction markets are busy. Try again in a moment.", "rate_limited");
    if (e.code === "unsupported_region") throw new HttpError(403, "Prediction trading is not available in this region.", "unsupported_region");
    if (e.code === "kalshi_buys_disabled") throw new HttpError(400, "This market no longer accepts new orders.", "market_closed");
    if (res.status === 401 || res.status === 403) throw new HttpError(503, "Prediction markets rejected RIFT's API key.", "provider_auth");
    throw new HttpError(res.status >= 500 ? 503 : 400, e.message || `Prediction request failed (${res.status})`, e.code || "provider_error");
  }
  return body as T;
}

// --------------------------------------------------------------------------
// Caching: short TTLs, shared in-flight requests, and stale data on failure,
// so a burst of page views costs one upstream call and a provider hiccup
// doesn't blank the page.
// --------------------------------------------------------------------------

const cache = new Map<string, { at: number; value: unknown }>();
const inflight = new Map<string, Promise<unknown>>();

async function cached<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value as T;
  const pending = inflight.get(key);
  if (pending) return pending as Promise<T>;
  const p = fn()
    .then((value) => {
      if (cache.size > 1000) cache.clear();
      cache.set(key, { at: Date.now(), value });
      return value;
    })
    .catch((e) => {
      if (hit && Date.now() - hit.at < 10 * 60_000) return hit.value as T;
      throw e;
    })
    .finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

// --------------------------------------------------------------------------
// Mapping
// --------------------------------------------------------------------------

type RawPricing = {
  buyYesPriceUsd?: number | null;
  buyNoPriceUsd?: number | null;
  sellYesPriceUsd?: number | null;
  sellNoPriceUsd?: number | null;
  volume?: number | null;
};

type RawMarket = {
  marketId: string;
  eventId?: string;
  provider?: string;
  title: string;
  status: string;
  result: string | null;
  openTime: number;
  closeTime: number;
  imageUrl?: string | null;
  rulesPrimary?: string;
  rulesSecondary?: string;
  outcomes?: string[];
  pricing?: RawPricing | null;
};

type RawEvent = {
  eventId: string;
  isActive: boolean;
  category: string;
  subcategory?: string;
  metadata?: { title?: string; subtitle?: string; imageUrl?: string; closeTime?: string } | null;
  markets?: RawMarket[] | null;
  volumeUsd?: string | null;
  volume24hr?: string | null;
  closeCondition?: string;
  rulesPdf?: string;
};

const usd = (micro: number | string | null | undefined) => {
  if (micro == null || micro === "") return null;
  const n = Number(micro);
  return Number.isFinite(n) ? n / MICRO : null;
};

function status(m: RawMarket): PredictionStatus {
  if (m.status === "cancelled") return "cancelled";
  if (m.result === "yes" || m.result === "no") return "resolved";
  // Trust Jupiter's status, not closeTime: live sports markets keep trading past their listed close.
  return m.status === "open" ? "open" : "closed";
}

function toMarket(m: RawMarket, e?: RawEvent | null): PredictionMarket {
  const p = m.pricing || {};
  const yesAsk = usd(p.buyYesPriceUsd);
  const yesBid = usd(p.sellYesPriceUsd);
  const yesPrice = yesAsk != null && yesBid != null ? (yesAsk + yesBid) / 2 : (yesAsk ?? yesBid);
  const rulesPdf = e?.rulesPdf?.startsWith("http") ? e.rulesPdf : null;
  return {
    provider: "jupiter",
    venue: m.provider || "polymarket",
    ticker: m.marketId,
    eventTicker: m.eventId || e?.eventId || "",
    eventTitle: e?.metadata?.title || null,
    title: m.title,
    subtitle: null,
    yesLabel: m.outcomes?.[0] || "Yes",
    noLabel: m.outcomes?.[1] || "No",
    imageUrl: m.imageUrl || e?.metadata?.imageUrl || null,
    category: e?.category || null,
    status: status(m),
    result: m.result === "yes" || m.result === "no" ? m.result : null,
    yesPrice,
    yesBid,
    yesAsk,
    noBid: usd(p.sellNoPriceUsd),
    noAsk: usd(p.buyNoPriceUsd),
    volume: p.volume ?? null,
    closeTime: m.closeTime * 1000,
    rules: [m.rulesPrimary, m.rulesSecondary, e?.closeCondition].filter((r): r is string => Boolean(r?.trim())),
    settlementSources: rulesPdf ? [{ name: "Full rules (PDF)", url: rulesPdf }] : [],
  };
}

function toEvent(e: RawEvent): PredictionEvent {
  const markets = (e.markets || []).map((m) => toMarket(m, e));
  // Multi-outcome events (elections, price ladders) read best with the favourites first.
  if (markets.length > 2) markets.sort((a, b) => (b.yesPrice ?? -1) - (a.yesPrice ?? -1));
  return {
    provider: "jupiter",
    ticker: e.eventId,
    title: e.metadata?.title || e.eventId,
    subtitle: e.metadata?.subtitle || null,
    category: e.category || null,
    imageUrl: e.metadata?.imageUrl || null,
    volume: usd(e.volumeUsd),
    volume24h: usd(e.volume24hr),
    markets,
  };
}

const validId = (id: string) => {
  if (!/^[A-Za-z0-9._\-]{1,120}$/.test(id)) throw new HttpError(400, "Invalid market id.");
  return encodeURIComponent(id);
};

// --------------------------------------------------------------------------
// Reads
// --------------------------------------------------------------------------

export async function listEvents(opts: { category?: string | null; limit?: number }): Promise<PredictionEvent[]> {
  const limit = Math.min(opts.limit ?? 30, 50);
  const q = new URLSearchParams({ includeMarkets: "true", filter: "trending", sortBy: "volume", sortDirection: "desc", start: "0", end: String(limit) });
  if (opts.category && (PREDICTION_CATEGORIES as readonly string[]).includes(opts.category)) q.set("category", opts.category);
  return cached(`events:${q}`, 30_000, async () => {
    const body = await jupFetch<{ data: RawEvent[] }>(`/events?${q}`);
    return body.data.filter((e) => e.isActive).map(toEvent);
  });
}

export async function listCategories(): Promise<string[]> {
  return [...PREDICTION_CATEGORIES];
}

export async function searchEvents(query: string): Promise<PredictionEvent[]> {
  const term = query.trim().slice(0, 200);
  if (!term) return [];
  const q = new URLSearchParams({ query: term, limit: "10", includeMarkets: "true" });
  return cached(`search:${q}`, 30_000, async () => {
    const body = await jupFetch<{ data: RawEvent[] }>(`/events/search?${q}`);
    return body.data.filter((e) => e.isActive).map(toEvent);
  });
}

async function getRawEvent(eventId: string, withMarkets: boolean) {
  return cached(`event:${eventId}:${withMarkets}`, 20_000, () =>
    jupFetch<RawEvent>(`/events/${validId(eventId)}${withMarkets ? "?includeMarkets=true" : ""}`),
  );
}

export async function getMarket(ticker: string): Promise<PredictionMarket> {
  const raw = await cached(`market:${ticker}`, 10_000, () => jupFetch<RawMarket>(`/markets/${validId(ticker)}`));
  const event = raw.eventId ? await getRawEvent(raw.eventId, false).catch(() => null) : null;
  return toMarket(raw, event);
}

export async function getEvent(eventTicker: string): Promise<PredictionEvent> {
  return toEvent(await getRawEvent(eventTicker, true));
}

/** YES probability over time. Jupiter keeps about seven days of 5-minute points. */
export async function getProbabilityHistory(ticker: string, rangeSec: number): Promise<ProbabilityPoint[]> {
  const body = await cached(`forecast:${ticker}`, 60_000, () =>
    jupFetch<{ forecast_history?: { end_period_ts: number; numerical_forecast: number }[] }>(`/forecast?marketId=${validId(ticker)}`),
  );
  const since = Date.now() - rangeSec * 1000;
  const points = (body.forecast_history || [])
    .map((p) => ({ time: p.end_period_ts * 1000, probability: p.numerical_forecast / 100 }))
    .filter((p) => p.time >= since && Number.isFinite(p.probability))
    .sort((a, b) => a.time - b.time);
  // Keep the chart light: at most ~400 points.
  const step = Math.max(1, Math.ceil(points.length / 400));
  return points.filter((_, i) => i % step === 0 || i === points.length - 1);
}

// --------------------------------------------------------------------------
// Positions
// --------------------------------------------------------------------------

type RawPosition = {
  pubkey: string;
  ownerPubkey?: string;
  owner?: string;
  marketId: string;
  eventId?: string;
  isYes: boolean;
  contractsDecimal?: string;
  contracts?: string;
  totalCostUsd?: string;
  avgPriceUsd?: string;
  markPriceUsd?: string | null;
  sellPriceUsd?: string | null;
  valueUsd?: string | null;
  pnlUsd?: string | null;
  payoutUsd?: string;
  openOrders?: number;
  claimable?: boolean;
  claimed?: boolean;
  claimedUsd?: string;
  eventMetadata?: { title?: string; imageUrl?: string } | null;
  marketMetadata?: { title?: string; status?: string; result?: string | null; eventId?: string } | null;
};

function toPosition(p: RawPosition): PredictionPosition {
  const result = p.marketMetadata?.result;
  return {
    positionPubkey: p.pubkey,
    marketTicker: p.marketId,
    eventTicker: p.eventId || p.marketMetadata?.eventId || null,
    title: p.marketMetadata?.title || p.marketId,
    eventTitle: p.eventMetadata?.title || null,
    outcome: p.isYes ? "yes" : "no",
    shares: Number(p.contractsDecimal ?? p.contracts ?? 0),
    avgPrice: usd(p.avgPriceUsd) ?? 0,
    costUsd: usd(p.totalCostUsd) ?? 0,
    markPrice: usd(p.markPriceUsd),
    sellPrice: usd(p.sellPriceUsd),
    valueUsd: usd(p.valueUsd),
    pnlUsd: usd(p.pnlUsd),
    payoutUsd: usd(p.payoutUsd) ?? 0,
    marketStatus: p.marketMetadata?.status || "open",
    marketResult: result === "yes" || result === "no" ? result : null,
    claimable: Boolean(p.claimable) && !p.claimed,
    claimed: Boolean(p.claimed),
    claimedUsd: usd(p.claimedUsd) ?? 0,
    openOrders: p.openOrders ?? 0,
    imageUrl: p.eventMetadata?.imageUrl || null,
  };
}

export async function getPositions(wallet: string): Promise<PredictionPosition[]> {
  const q = new URLSearchParams({ ownerPubkey: wallet, start: "0", end: "100" });
  const body = await jupFetch<{ data: RawPosition[] }>(`/positions?${q}`);
  return body.data.map(toPosition).filter((p) => p.shares > 0 || p.openOrders > 0 || p.claimable);
}

/** Loads a position and checks it belongs to `wallet`, so users can only act on their own. */
export async function getOwnedPosition(wallet: string, positionPubkey: string): Promise<PredictionPosition> {
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(positionPubkey)) throw new HttpError(400, "Invalid position.");
  const raw = await jupFetch<RawPosition>(`/positions/${positionPubkey}`);
  if ((raw.ownerPubkey || raw.owner) !== wallet) throw new HttpError(403, "That position belongs to another wallet.");
  return toPosition(raw);
}

// --------------------------------------------------------------------------
// Orders: Jupiter builds an unsigned transaction, the user's wallet signs it,
// and RIFT submits it to Jupiter's /execute, then verifies it on-chain.
// --------------------------------------------------------------------------

type RawOrderBuild = {
  transaction: string | null;
  execution?: { context?: Record<string, unknown> } | null;
  order?: {
    contractsDecimal?: string;
    newContractsDecimal?: string;
    orderCostUsd?: string;
    newAvgPriceUsd?: string;
    estimatedTotalFeeUsd?: string;
    payoutUsd?: string;
    newPayoutUsd?: string;
  } | null;
};

function toBuild(r: RawOrderBuild): PredictionOrderBuild {
  if (!r.transaction) throw new HttpError(503, "No transaction came back for this order. Try again.");
  const o = r.order || {};
  return {
    transaction: r.transaction,
    context: r.execution?.context ?? null,
    contracts: Number(o.contractsDecimal ?? o.newContractsDecimal ?? 0),
    costUsd: usd(o.orderCostUsd) ?? 0,
    feeUsd: usd(o.estimatedTotalFeeUsd) ?? 0,
    avgPrice: usd(o.newAvgPriceUsd),
    payoutUsd: usd(o.payoutUsd ?? o.newPayoutUsd) ?? 0,
  };
}

async function tradingActive() {
  const s = await cached("trading-status", 30_000, () => jupFetch<{ trading_active?: boolean }>("/trading-status"));
  if (s.trading_active === false) throw new HttpError(503, "Prediction trading is paused right now. Try again shortly.", "trading_paused");
}

export async function buildBuyOrder(wallet: string, ticker: string, outcome: "yes" | "no", amountUsd: number): Promise<PredictionOrderBuild> {
  if (!(amountUsd >= MIN_ORDER_USD)) throw new HttpError(400, `Minimum order is $${MIN_ORDER_USD}.`);
  const market = await getMarket(ticker);
  if (market.status !== "open") throw new HttpError(400, "This market is not open for new orders.");
  await tradingActive();
  return toBuild(
    await jupFetch<RawOrderBuild>("/orders", {
      method: "POST",
      body: JSON.stringify({
        ownerPubkey: wallet,
        marketId: market.ticker,
        isYes: outcome === "yes",
        isBuy: true,
        depositAmount: String(Math.floor(amountUsd * MICRO)),
        depositMint: USDC_MINT,
      }),
    }),
  );
}

/** Sells every contract in a position at the current price. */
export async function buildSellOrder(wallet: string, positionPubkey: string): Promise<PredictionOrderBuild> {
  const pos = await getOwnedPosition(wallet, positionPubkey);
  if (!(pos.shares > 0)) throw new HttpError(400, "This position has nothing left to sell.");
  if (pos.marketStatus !== "open") throw new HttpError(400, "This market has closed. Winning positions are claimed instead.");
  await tradingActive();
  return toBuild(
    await jupFetch<RawOrderBuild>(`/positions/${positionPubkey}`, { method: "DELETE", body: JSON.stringify({ ownerPubkey: wallet }) }),
  );
}

/** Builds the transaction that pays out a winning position ($1 per contract). */
export async function buildClaim(wallet: string, positionPubkey: string): Promise<{ transaction: string; payoutUsd: number }> {
  const pos = await getOwnedPosition(wallet, positionPubkey);
  if (pos.claimed) throw new HttpError(400, "This position has already been paid out.");
  if (!pos.claimable) throw new HttpError(400, "This position isn't claimable yet.");
  const r = await jupFetch<{ transaction?: string | null; position?: { payoutAmountUsd?: string } }>(`/positions/${positionPubkey}/claim`, {
    method: "POST",
    body: JSON.stringify({ ownerPubkey: wallet }),
  });
  if (!r.transaction) throw new HttpError(400, "This market pays out automatically. Nothing to claim.");
  return { transaction: r.transaction, payoutUsd: usd(r.position?.payoutAmountUsd) ?? pos.payoutUsd };
}

/** Hands a wallet-signed order or sell transaction to Jupiter for execution. Returns the signature. */
export async function executeSigned(signedTransaction: string, context: Record<string, unknown> | null | undefined): Promise<string> {
  const r = await jupFetch<{ status: "Success" | "Failed"; signature?: string | null; error?: string | null }>("/execute", {
    method: "POST",
    body: JSON.stringify({ signedTransaction, ...(context ? { context } : {}) }),
  });
  if (r.status !== "Success" || !r.signature) throw new HttpError(502, r.error || "The order didn't go through. Nothing was charged.", "execution_failed");
  return r.signature;
}
