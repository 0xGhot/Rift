import "server-only";
import { serverEnv } from "@/lib/server/env";
import { HttpError } from "@/lib/server/http";
import type { PredictionEvent, PredictionMarket, PredictionPosition, ProbabilityPoint } from "./types";

/**
 * World prediction markets (https://docs.world.xyz).
 * Endpoints and fields follow World's published OpenAPI specs
 * (metadata-openapi.json, order-openapi.json). Requires WORLD_API_KEY, which
 * stays on the server. Without it, prediction features report "not connected".
 */

export const WORLD_PROGRAM_ID = "prediCtPZCttYMvm2W3PtxmMxLmT1dtN7riU6Cxh6tM";
export const CASH_MINT = "CASHx9KJUStyftLFWGvEVf59SGeG9sh5FfcnZMVPCASH";
const CASH_DECIMALS = 6;

export function worldConfigured() {
  return Boolean(serverEnv.worldApiKey());
}

function requireKey() {
  const key = serverEnv.worldApiKey();
  if (!key) throw new HttpError(503, "Prediction markets are not connected yet (World API key pending).", "provider_not_configured");
  return key;
}

async function worldFetch<T>(base: string, path: string, init?: RequestInit): Promise<T> {
  const key = requireKey();
  let res: Response;
  try {
    res = await fetch(`${base}${path}`, {
      ...init,
      headers: { accept: "application/json", "x-api-key": key, ...(init?.headers || {}) },
      signal: AbortSignal.timeout(12_000),
      cache: "no-store",
    });
  } catch {
    throw new HttpError(503, "World is unreachable right now. Try again shortly.", "provider_unavailable");
  }
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    /* ignore */
  }
  if (!res.ok) {
    const b = body as { msg?: string; message?: string; code?: string } | null;
    if (res.status === 404) throw new HttpError(404, "Prediction market not found.", "not_found");
    if (b?.code === "wallet_restricted") throw new HttpError(403, "World is not available for this wallet's region.", "wallet_restricted");
    if (b?.code === "route_not_found") throw new HttpError(400, "No liquidity for that order right now.", "route_not_found");
    throw new HttpError(res.status >= 500 ? 503 : 400, b?.msg || b?.message || `World request failed (${res.status})`, b?.code || "provider_error");
  }
  return body as T;
}

const meta = <T>(path: string) => worldFetch<T>(serverEnv.worldMetadataUrl(), path);

// --------------------------------------------------------------------------
// Mapping
// --------------------------------------------------------------------------

type RawMarket = {
  ticker: string;
  eventTicker: string;
  title: string;
  subtitle: string;
  yesSubTitle: string;
  noSubTitle: string;
  status: string;
  result: string;
  openTime: number;
  closeTime: number;
  expirationTime: number;
  closedAt?: number | null;
  imageUrl?: string | null;
  yesBid?: string | null;
  yesAsk?: string | null;
  noBid?: string | null;
  noAsk?: string | null;
  volumeFp?: string | null;
  volume24hFp?: string | null;
  openInterestFp?: string | null;
  uniqueTraders: number;
  trades24h: number;
  yesRedemptionValue?: number | null;
  rulesPrimary: RulesSummary;
  rulesSecondary: RulesSummary;
  accounts: Record<string, { yesMint: string; noMint: string; isInitialized: boolean; scalarOutcomePct?: number | null }>;
};
type RulesSummary = { template: string; tokens: Record<string, { type: "string"; value: string } | { type: "timestamp"; value: number }> };

type RawEvent = {
  ticker: string;
  seriesTicker: string;
  title: string;
  subtitle: string;
  category?: string | null;
  tags: string[];
  imageUrl?: string | null;
  mutuallyExclusive: boolean;
  strikeDate?: number | null;
  volumeFp?: string | null;
  volume24hFp?: string | null;
  uniqueTraders?: number | null;
  settlementSources?: { name: string; url?: string | null }[] | null;
  markets?: RawMarket[] | null;
};

function num(s: string | null | undefined): number | null {
  if (s == null) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function renderRules(r: RulesSummary | null | undefined): string | null {
  if (!r?.template) return null;
  return r.template.replace(/\{(\w+)\}/g, (_, k: string) => {
    const t = r.tokens?.[k];
    if (!t) return `{${k}}`;
    if (t.type === "timestamp") return new Date(t.value * 1000).toUTCString().replace(" GMT", " UTC");
    return t.value;
  });
}

/** World lifecycle → RIFT display status. */
function lifecycle(m: RawMarket): PredictionMarket["status"] {
  if (m.accounts?.[CASH_MINT]?.scalarOutcomePct != null && m.status !== "active") return "cancelled";
  if (m.status === "finalized" || m.status === "determined") return "resolved";
  if (m.status === "active" && m.closeTime * 1000 > Date.now() && !m.closedAt) return "open";
  if (m.status === "initialized") return "upcoming";
  return "closed";
}

function toMarket(m: RawMarket, event?: RawEvent): PredictionMarket {
  const yesBid = num(m.yesBid);
  const yesAsk = num(m.yesAsk);
  const yesMid = yesBid != null && yesAsk != null ? (yesBid + yesAsk) / 2 : (yesAsk ?? yesBid);
  const accounts = m.accounts?.[CASH_MINT];
  return {
    provider: "world",
    ticker: m.ticker,
    eventTicker: m.eventTicker,
    eventTitle: event?.title ?? null,
    title: m.title,
    subtitle: m.subtitle || null,
    yesLabel: m.yesSubTitle || "Yes",
    noLabel: m.noSubTitle || "No",
    imageUrl: m.imageUrl || event?.imageUrl || null,
    category: event?.category || null,
    status: lifecycle(m),
    rawStatus: m.status,
    result: m.result || null,
    yesPrice: yesMid,
    yesBid,
    yesAsk,
    noBid: num(m.noBid),
    noAsk: num(m.noAsk),
    volume: num(m.volumeFp),
    volume24h: num(m.volume24hFp),
    uniqueTraders: m.uniqueTraders ?? null,
    closeTime: m.closeTime * 1000,
    expirationTime: m.expirationTime * 1000,
    rules: [renderRules(m.rulesPrimary), renderRules(m.rulesSecondary)].filter(Boolean) as string[],
    settlementSources: event?.settlementSources || [],
    yesMint: accounts?.yesMint ?? null,
    noMint: accounts?.noMint ?? null,
  };
}

function toEvent(e: RawEvent): PredictionEvent {
  return {
    provider: "world",
    ticker: e.ticker,
    title: e.title,
    subtitle: e.subtitle || null,
    category: e.category || null,
    imageUrl: e.imageUrl || null,
    mutuallyExclusive: e.mutuallyExclusive,
    volume: num(e.volumeFp),
    volume24h: num(e.volume24hFp),
    uniqueTraders: e.uniqueTraders ?? null,
    markets: (e.markets || []).map((m) => toMarket(m, e)),
  };
}

// --------------------------------------------------------------------------
// Reads (lightly cached)
// --------------------------------------------------------------------------

const cache = new Map<string, { at: number; value: unknown }>();
async function cached<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value as T;
  const value = await fn();
  cache.set(key, { at: Date.now(), value });
  if (cache.size > 500) cache.clear();
  return value;
}

export async function listEvents(opts: { category?: string | null; limit?: number; sortBy?: string }): Promise<PredictionEvent[]> {
  const q = new URLSearchParams({
    withNestedMarkets: "true",
    status: "active",
    limit: String(Math.min(opts.limit ?? 30, 60)),
    sortBy: opts.sortBy || "volume24h",
    sortOrder: "desc",
  });
  if (opts.category) q.set("category", opts.category);
  return cached(`events:${q}`, 15_000, async () => {
    const body = await meta<{ events: RawEvent[] }>(`/api/v1/events?${q}`);
    return body.events.map(toEvent);
  });
}

export async function listCategories(): Promise<string[]> {
  return cached("categories", 300_000, async () => {
    const body = await meta<{ categories: Record<string, string[]> }>(`/api/v1/categories?status=active`);
    return Object.keys(body.categories);
  });
}

export async function searchEvents(query: string): Promise<PredictionEvent[]> {
  const q = new URLSearchParams({ q: query, limit: "10", withNestedMarkets: "true", status: "active" });
  const body = await meta<{ events?: RawEvent[] }>(`/api/v1/search?${q}`);
  return (body.events || []).map(toEvent);
}

export async function getMarket(ticker: string): Promise<PredictionMarket> {
  if (!/^[A-Za-z0-9._\-]{1,120}$/.test(ticker)) throw new HttpError(400, "Invalid market ticker.");
  return cached(`market:${ticker}`, 10_000, async () => {
    const m = await meta<RawMarket>(`/api/v1/market/${encodeURIComponent(ticker)}`);
    let event: RawEvent | undefined;
    try {
      event = await meta<RawEvent>(`/api/v1/event/${encodeURIComponent(m.eventTicker)}`);
    } catch {
      event = undefined;
    }
    return toMarket(m, event);
  });
}

export async function getEvent(eventTicker: string): Promise<PredictionEvent> {
  if (!/^[A-Za-z0-9._\-]{1,120}$/.test(eventTicker)) throw new HttpError(400, "Invalid event ticker.");
  return cached(`event:${eventTicker}`, 10_000, async () =>
    toEvent(await meta<RawEvent>(`/api/v1/event/${encodeURIComponent(eventTicker)}?withNestedMarkets=true`)),
  );
}

export async function getProbabilityHistory(ticker: string, rangeSec: number): Promise<ProbabilityPoint[]> {
  const end = Math.floor(Date.now() / 1000);
  const start = end - rangeSec;
  const resolution = rangeSec <= 86_400 ? 300 : rangeSec <= 7 * 86_400 ? 900 : 3600;
  const q = new URLSearchParams({ startTs: String(start), endTs: String(end), resolution: String(resolution) });
  return cached(`hist:${ticker}:${rangeSec}`, 30_000, async () => {
    const body = await meta<{ points: { ts: number; percentage: number }[] }>(
      `/api/v1/market/${encodeURIComponent(ticker)}/percentage-history?${q}`,
    );
    return body.points.map((p) => ({ time: p.ts * 1000, probability: p.percentage }));
  });
}

export async function getPositions(wallet: string): Promise<PredictionPosition[]> {
  const body = await meta<{
    positions: {
      marketTicker: string;
      eventTicker: string;
      marketTitle: string;
      outcome: string;
      size: string;
      avgEntryPrice: string;
      costBasisUsd: string;
      markPrice?: string | null;
      marketValueUsd?: string | null;
      unrealizedPnlUsd?: string | null;
      status: string;
      imageUrl?: string | null;
    }[];
  }>(`/api/v1/positions?wallet=${encodeURIComponent(wallet)}`);
  const scale = 10 ** CASH_DECIMALS;
  return body.positions.map((p) => ({
    marketTicker: p.marketTicker,
    eventTicker: p.eventTicker,
    title: p.marketTitle,
    outcome: p.outcome === "no" ? "no" : "yes",
    shares: Number(p.size) / scale,
    avgPrice: Number(p.avgEntryPrice),
    costUsd: Number(p.costBasisUsd) / scale,
    markPrice: num(p.markPrice),
    valueUsd: p.marketValueUsd != null ? Number(p.marketValueUsd) / scale : null,
    pnlUsd: p.unrealizedPnlUsd != null ? Number(p.unrealizedPnlUsd) / scale : null,
    status: p.status,
    imageUrl: p.imageUrl ?? null,
  }));
}

// --------------------------------------------------------------------------
// Orders: quote + unsigned transaction from the Order API, submit via Lander.
// --------------------------------------------------------------------------

export type WorldOrderBuild = {
  transaction: string;
  inAmount: number;
  outAmount: number;
  priceImpactPct: number | null;
  lastValidBlockHeight: number | null;
};

export async function buildBuyOrder(wallet: string, ticker: string, outcome: "yes" | "no", amountUsd: number): Promise<WorldOrderBuild> {
  const market = await getMarket(ticker);
  if (market.status !== "open") throw new HttpError(400, "This market is not open for new participation.");
  const outputMint = outcome === "yes" ? market.yesMint : market.noMint;
  if (!outputMint) throw new HttpError(503, "This market is not tradable yet.");
  if (!(amountUsd >= 1)) throw new HttpError(400, "Minimum order is $1.");
  const q = new URLSearchParams({
    inputMint: CASH_MINT,
    outputMint,
    amount: String(Math.round(amountUsd * 10 ** CASH_DECIMALS)),
    userPublicKey: wallet,
    slippageBps: "auto",
    dynamicComputeUnitLimit: "true",
    transactionVersion: "v0",
  });
  const r = await worldFetch<{
    transaction?: string;
    inAmount: string;
    outAmount: string;
    priceImpactPct?: string | null;
    lastValidBlockHeight?: number | null;
  }>(serverEnv.worldOrderUrl(), `/order?${q}`);
  if (!r.transaction) throw new HttpError(503, "World did not return a transaction for this order.");
  return {
    transaction: r.transaction,
    inAmount: Number(r.inAmount) / 10 ** CASH_DECIMALS,
    outAmount: Number(r.outAmount) / 10 ** CASH_DECIMALS,
    priceImpactPct: num(r.priceImpactPct ?? null),
    lastValidBlockHeight: r.lastValidBlockHeight ?? null,
  };
}

/** Submit a wallet-signed transaction through World's Lander (required by World). */
export async function submitViaLander(signedBase64: string): Promise<string> {
  const body = await worldFetch<{ result?: string; error?: { message?: string } }>(serverEnv.worldLanderUrl(), "", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "sendTransaction",
      params: [signedBase64, { encoding: "base64", skipPreflight: true }],
    }),
  });
  if (!body.result) throw new HttpError(502, body.error?.message || "Lander rejected the transaction.", "lander_error");
  return body.result;
}
