import { NextResponse } from "next/server";
import { route, HttpError } from "@/lib/server/http";
import { serverEnv } from "@/lib/server/env";
import { rateLimit } from "@/lib/server/ratelimit";

/**
 * Same-origin Solana JSON-RPC proxy for the browser.
 *
 * The public mainnet endpoint answers 403 to any request carrying a browser Origin, and a
 * paid endpoint's key shouldn't ship to the client. The browser talks to this route instead,
 * and only the methods the app's wallet and trading flows need are forwarded.
 */
const ALLOWED = new Set([
  "getLatestBlockhash",
  "isBlockhashValid",
  "getBlockHeight",
  "getSlot",
  "getEpochInfo",
  "getBalance",
  "getAccountInfo",
  "getMultipleAccounts",
  "getTokenAccountBalance",
  "getTokenAccountsByOwner",
  "getParsedTokenAccountsByOwner",
  "getMinimumBalanceForRentExemption",
  "getFeeForMessage",
  "getRecentPrioritizationFees",
  "getSignatureStatuses",
  "getTransaction",
  "simulateTransaction",
  "sendTransaction",
  "getGenesisHash",
  "getVersion",
  "getHealth",
]);
const MAX_BODY = 64 * 1024;
const MAX_BATCH = 20;

type RpcCall = { jsonrpc?: string; id?: unknown; method?: unknown };

export const POST = route(async (req: Request) => {
  rateLimit(`rpc:${req.headers.get("x-forwarded-for") || "local"}`, 600, 60_000);
  const text = await req.text();
  if (text.length > MAX_BODY) throw new HttpError(413, "Request too large.");
  let body: RpcCall | RpcCall[];
  try {
    body = JSON.parse(text);
  } catch {
    throw new HttpError(400, "Request body must be JSON.");
  }
  const calls = Array.isArray(body) ? body : [body];
  if (!calls.length || calls.length > MAX_BATCH) throw new HttpError(400, "Bad batch size.");
  for (const c of calls) {
    if (typeof c?.method !== "string" || !ALLOWED.has(c.method)) {
      return NextResponse.json({ jsonrpc: "2.0", id: c?.id ?? null, error: { code: -32601, message: `Method not allowed: ${String(c?.method)}` } }, { status: 403 });
    }
  }

  const upstream = await fetch(serverEnv.solanaRpcUrl(), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: text,
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  }).catch(() => null);
  if (!upstream) throw new HttpError(502, "Solana RPC is unreachable. Try again.");
  return new NextResponse(upstream.body, {
    status: upstream.status,
    headers: { "content-type": upstream.headers.get("content-type") || "application/json", "cache-control": "no-store" },
  });
});
