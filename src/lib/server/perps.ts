import "server-only";
import { PublicKey } from "@solana/web3.js";
import { sql } from "./db";
import { serverEnv } from "./env";
import { HttpError } from "./http";
import { notify } from "./posts";
import { getDayMarks, getPositions, getPerpMarket, PHOENIX_PROGRAM_ID } from "@/lib/phoenix/server";
import type { PhoenixPositionSummary } from "@/lib/phoenix/types";
import { rpc, verifyTransaction } from "@/lib/solana/verify";

export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

export async function walletUsdcBalance(wallet: string): Promise<number> {
  try {
    const res = await rpc().getParsedTokenAccountsByOwner(new PublicKey(wallet), { mint: new PublicKey(USDC_MINT) });
    return res.value.reduce((s, a) => s + Number(a.account.data.parsed?.info?.tokenAmount?.uiAmount ?? 0), 0);
  } catch {
    return 0;
  }
}

export async function recordTx(
  userId: string,
  signature: string,
  type: string,
  provider: string,
  status: "submitted" | "confirmed" | "failed",
  details?: unknown,
  error?: string,
) {
  await sql`
    insert into transactions (user_id, transaction_signature, transaction_type, provider, status, details, error, confirmed_at)
    values (${userId}, ${signature}, ${type}, ${provider}, ${status}, ${details ? sql.json(details as never) : null}, ${error ?? null},
            ${status === "confirmed" ? sql`now()` : null})
    on conflict (transaction_signature) do update set status = excluded.status, error = excluded.error,
      confirmed_at = coalesce(transactions.confirmed_at, excluded.confirmed_at)`;
}

async function assertTxOwner(userId: string, signature: string) {
  const rows = await sql<{ user_id: string }[]>`select user_id from transactions where transaction_signature = ${signature}`;
  if (rows[0] && rows[0].user_id !== userId) throw new HttpError(409, "This transaction is already linked to another account.");
}

const sizeOf = (p: PhoenixPositionSummary) => Math.max(0, Number(p.entrySize) - Number(p.exitSize || 0));

/** One look at Phoenix's indexed open positions for a market and side (newest first). */
async function findOpenPosition(wallet: string, symbol: string, direction: "long" | "short") {
  const open = await getPositions(wallet, "open");
  return (
    open
      .filter((p) => p.marketSymbol.replace(/-PERP$/, "") === symbol && p.side === direction)
      .sort((a, b) => Date.parse(b.openedAt) - Date.parse(a.openedAt))[0] ?? null
  );
}

export type OpenIntent = {
  symbol: string;
  direction: "long" | "short";
  collateral: number;
  leverage: number;
  takeProfit?: number | null;
  stopLoss?: number | null;
  postId?: string | null;
  copiedFromPostId?: string | null;
  /** Margin as a share of the trader's available balance at open. */
  riskPct?: number | null;
};

/**
 * Records an opened position once its transaction is confirmed on-chain, signed by the user and
 * routed through Phoenix. Phoenix's position indexer trails the chain by seconds, so this takes a
 * single look for the position: if it isn't indexed yet the trade is recorded from the intent and
 * the mark price, and syncUserTrades links it to the Phoenix position (real entry, size, id) later.
 * Idempotent on signature.
 */
export async function confirmOpen(user: { id: string; wallet_address: string }, signature: string, intent: OpenIntent) {
  await assertTxOwner(user.id, signature);
  const existing = await sql<{ id: string }[]>`select id from trades where execution_id = ${signature}`;
  if (existing[0]) return { status: "verified" as const, tradeId: existing[0].id };

  const verified = await verifyTransaction(signature, user.wallet_address, [PHOENIX_PROGRAM_ID]);
  await recordTx(user.id, signature, "perp_open", "phoenix", "confirmed", intent);

  const market = await getPerpMarket(intent.symbol);
  const pos = await findOpenPosition(user.wallet_address, market.symbol, intent.direction).catch(() => null);

  // Adding to a position RIFT already tracks (Phoenix keeps one isolated position per market and side).
  const tracked = pos
    ? (await sql<{ id: string }[]>`select id from trades where provider_position_id = ${pos.positionId}`)[0]
    : (await sql<{ id: string }[]>`
        select id from trades where user_id = ${user.id} and market_id = ${market.symbol} and direction = ${intent.direction}
          and status = 'open' and provider_position_id is null order by opened_at desc limit 1`)[0];
  if (tracked) {
    if (pos) {
      const size = sizeOf(pos);
      const entry = Number(pos.avgEntryPrice);
      await sql`update trades set size_base = ${size}, entry_price = ${entry}, position_size = ${size * entry},
                collateral = collateral + ${intent.collateral}, updated_at = now() where id = ${tracked.id}`;
    } else {
      await sql`update trades set collateral = collateral + ${intent.collateral},
                position_size = position_size + ${intent.collateral * intent.leverage}, updated_at = now() where id = ${tracked.id}`;
    }
    return { status: "verified" as const, tradeId: tracked.id };
  }

  // Not indexed yet: estimate from the mark until sync replaces it with Phoenix's fill.
  const mark = market.markPrice ?? 0;
  const estNotional = intent.collateral * intent.leverage;
  const entry = pos ? Number(pos.avgEntryPrice) : mark;
  const size = pos ? sizeOf(pos) : mark > 0 ? estNotional / mark : null;
  const notional = pos ? sizeOf(pos) * Number(pos.avgEntryPrice) : estNotional;
  const openedAt = pos?.openedAt ?? (verified.blockTime ? new Date(verified.blockTime * 1000).toISOString() : new Date().toISOString());
  const riskPct = intent.riskPct != null && intent.riskPct > 0 ? Math.min(1, intent.riskPct) : null;

  let copiedFrom: { id: string; user_id: string; thesis_id: string | null } | null = null;
  if (intent.copiedFromPostId) {
    const rows = await sql<{ id: string; user_id: string; thesis_id: string | null }[]>`
      select p.id, p.user_id, t.id as thesis_id from posts p left join theses t on t.post_id = p.id
      where p.id = ${intent.copiedFromPostId} and p.status = 'active'`;
    copiedFrom = rows[0] ?? null;
  }
  let thesisId: string | null = null;
  if (intent.postId) {
    const rows = await sql<{ id: string }[]>`
      select t.id from theses t join posts p on p.id = t.post_id where p.id = ${intent.postId} and p.user_id = ${user.id}`;
    thesisId = rows[0]?.id ?? null;
  }

  const tradeId = await sql.begin(async (tx) => {
    const [t] = await tx<{ id: string }[]>`
      insert into trades (user_id, post_id, thesis_id, copied_from_post_id, market_id, direction, execution_id,
        provider_position_id, subaccount_index, position_size, size_base, collateral, leverage, entry_price,
        take_profit, stop_loss, risk_pct, status, opened_at)
      values (${user.id}, ${thesisId ? (intent.postId ?? null) : null}, ${thesisId}, ${copiedFrom?.id ?? null}, ${market.symbol}, ${intent.direction}, ${signature},
        ${pos?.positionId ?? null}, ${pos?.subaccountIndex ?? null}, ${notional}, ${size}, ${intent.collateral}, ${intent.leverage}, ${entry},
        ${intent.takeProfit ?? null}, ${intent.stopLoss ?? null}, ${riskPct}, 'open', ${openedAt})
      returning id`;

    // Creator attribution: only for verified copies of someone else's callout, only when RIFT charges a builder fee.
    const bps = serverEnv.phoenixBuilderAuthority() ? serverEnv.phoenixBuilderFeeBps() : 0;
    if (copiedFrom && copiedFrom.user_id !== user.id && bps > 0) {
      const fee = (notional * bps) / 10_000;
      const rate = serverEnv.creatorRewardRate();
      await tx`
        insert into creator_rewards (creator_id, follower_id, post_id, thesis_id, trade_id, execution_id,
          eligible_platform_fee, reward_rate, reward_amount, status)
        values (${copiedFrom.user_id}, ${user.id}, ${copiedFrom.id}, ${copiedFrom.thesis_id}, ${t.id}, ${signature},
          ${fee}, ${rate}, ${fee * rate}, 'pending')
        on conflict do nothing`;
    }
    return t.id;
  });

  if (copiedFrom && copiedFrom.user_id !== user.id) {
    await notify(copiedFrom.user_id, user.id, "copy_executed", copiedFrom.id);
  }
  return { status: "verified" as const, tradeId, linked: Boolean(pos) };
}

export async function confirmClose(user: { id: string; wallet_address: string }, signature: string, tradeId: string) {
  await assertTxOwner(user.id, signature);
  const rows = await sql<{ id: string; status: string; provider_position_id: string | null; close_signature: string | null }[]>`
    select id, status, provider_position_id, close_signature from trades where id = ${tradeId} and user_id = ${user.id}`;
  const trade = rows[0];
  if (!trade) throw new HttpError(404, "Position not found.");
  if (trade.status !== "open") return { status: "verified" as const };
  await verifyTransaction(signature, user.wallet_address, [PHOENIX_PROGRAM_ID]);
  await recordTx(user.id, signature, "perp_close", "phoenix", "confirmed", { tradeId });
  await sql`update trades set close_signature = ${signature} where id = ${tradeId} and close_signature is null`;
  const synced = await syncUserTrades(user.id, user.wallet_address, 4);
  return { status: synced.includes(tradeId) ? ("verified" as const) : ("indexing" as const) };
}

/** Closes the user didn't make themselves: worth a notification. Manual closes and flips are not. */
const NOTIFY_REASONS = new Set(["takeProfit", "stopLoss", "liquidated", "adl"]);
// A trade recorded on confirmation whose position Phoenix never reports was not filled.
const UNFILLED_AFTER_MS = 60 * 60_000;

/**
 * Reconciles RIFT's open trades with Phoenix. Trades recorded before Phoenix indexed them are
 * linked to their position. Positions that Phoenix reports as closed (manual close, TP/SL,
 * liquidation, ADL) are finalized with Phoenix's realized PnL, exit price, fees and close reason.
 * Safe to run concurrently: each close is applied, and notified, once. Returns closed trade ids.
 */
export async function syncUserTrades(userId: string, wallet: string, attempts = 1): Promise<string[]> {
  const open = await sql<{ id: string; provider_position_id: string | null; market_id: string; direction: string; opened_at: Date }[]>`
    select id, provider_position_id, market_id, direction, opened_at from trades where user_id = ${userId} and status = 'open'`;
  if (!open.length) return [];
  const closedIds: string[] = [];
  for (let i = 0; i < attempts; i++) {
    const [openPos, closedPos] = await Promise.all([getPositions(wallet, "open"), getPositions(wallet, "closed")]);
    await linkUnindexed(userId, open, [...openPos, ...closedPos]);
    if (i === 0) await backfillCloseReasons(userId, closedPos);
    const openSet = new Set(openPos.map((p) => p.positionId));
    const closedMap = new Map(closedPos.map((p) => [p.positionId, p]));
    for (const t of open) {
      if (!t.provider_position_id || closedIds.includes(t.id)) continue;
      const stillOpen = openPos.find((p) => p.positionId === t.provider_position_id);
      if (stillOpen) {
        const size = sizeOf(stillOpen);
        await sql`update trades set size_base = ${size}, entry_price = ${Number(stillOpen.avgEntryPrice)},
                  position_size = ${size * Number(stillOpen.avgEntryPrice)}, updated_at = now()
                  where id = ${t.id} and status = 'open'`;
        continue;
      }
      const c = closedMap.get(t.provider_position_id);
      if (!c || openSet.has(t.provider_position_id)) continue;
      const status = c.closeReason === "liquidated" ? "liquidated" : "closed";
      const updated = await sql`
        update trades set status = ${status}, exit_price = ${c.avgExitPrice != null ? Number(c.avgExitPrice) : null},
          realized_pnl = ${Number(c.netPnl)}, fees = ${Number(c.fees)}, close_reason = ${c.closeReason ?? null},
          closed_at = ${c.closedAt ?? new Date().toISOString()}, updated_at = now()
        where id = ${t.id} and status = 'open' returning id`;
      // Another request may have closed it first; only the one that did notifies.
      if (!updated.length) continue;
      closedIds.push(t.id);
      if (c.closeReason && NOTIFY_REASONS.has(c.closeReason)) await notify(userId, null, "position_event", t.id);
    }
    if (closedIds.length || i === attempts - 1) break;
    await new Promise((r) => setTimeout(r, 2000));
  }
  return closedIds;
}

/** Fills in Phoenix's close reason on closed trades recorded before RIFT stored it. */
async function backfillCloseReasons(userId: string, closed: PhoenixPositionSummary[]) {
  const known = closed.filter((p) => p.closeReason);
  if (!known.length) return;
  await sql`
    update trades t set close_reason = v.reason
    from unnest(${known.map((p) => p.positionId)}::text[], ${known.map((p) => p.closeReason!)}::text[]) as v(pid, reason)
    where t.user_id = ${userId} and t.status <> 'open' and t.close_reason is null and t.provider_position_id = v.pid`;
}

/** Links trades recorded at confirmation to the Phoenix position they opened, once it is indexed. */
async function linkUnindexed(
  userId: string,
  open: { id: string; provider_position_id: string | null; market_id: string; direction: string; opened_at: Date }[],
  positions: PhoenixPositionSummary[],
) {
  const unlinked = open.filter((t) => !t.provider_position_id);
  if (!unlinked.length) return;
  const tracked = new Set(
    (await sql<{ p: string }[]>`select provider_position_id as p from trades where user_id = ${userId} and provider_position_id is not null`).map((r) => r.p),
  );
  for (const t of unlinked) {
    const since = new Date(t.opened_at).getTime() - 2 * 60_000;
    const match = positions
      .filter((p) => !tracked.has(p.positionId) && p.marketSymbol.replace(/-PERP$/, "") === t.market_id && p.side === t.direction && Date.parse(p.openedAt) >= since)
      .sort((a, b) => Date.parse(a.openedAt) - Date.parse(b.openedAt))[0];
    if (!match) {
      if (Date.now() - new Date(t.opened_at).getTime() > UNFILLED_AFTER_MS) {
        await sql`delete from trades where id = ${t.id} and provider_position_id is null and status = 'open'`;
      }
      continue;
    }
    try {
      const size = sizeOf(match);
      const entry = Number(match.avgEntryPrice);
      const linked = await sql`
        update trades set provider_position_id = ${match.positionId}, subaccount_index = ${match.subaccountIndex},
          opened_at = ${match.openedAt}, updated_at = now(),
          size_base = coalesce(${size || null}, size_base), entry_price = ${entry}, position_size = coalesce(${size ? size * entry : null}, position_size)
        where id = ${t.id} and provider_position_id is null returning id`;
      if (linked.length) {
        t.provider_position_id = match.positionId;
        tracked.add(match.positionId);
      }
    } catch {
      /* a concurrent sync linked this position first */
    }
  }
}

/**
 * Account PnL over the last 24 hours, across every Phoenix position (not only RIFT's):
 * realized on positions closed in the window, plus the unrealized move since the later of
 * open time and 24h ago. `pct` is relative to equity at the start of the window.
 */
export async function dayPnl(wallet: string, equity: number) {
  const since = Date.now() - 86_400_000;
  const [open, closed, marks] = await Promise.all([getPositions(wallet, "open"), getPositions(wallet, "closed", 1), getDayMarks()]);
  let realized = 0;
  for (const p of closed) if (p.closedAt && Date.parse(p.closedAt) >= since) realized += Number(p.netPnl) || 0;
  let unrealized = 0;
  for (const p of open) {
    const m = marks[p.marketSymbol.replace(/-PERP$/, "")];
    if (!m) continue;
    const ref = Date.parse(p.openedAt) >= since || m.prevDay == null ? Number(p.avgEntryPrice) : m.prevDay;
    unrealized += (p.side === "long" ? 1 : -1) * sizeOf(p) * (m.mark - ref);
  }
  const pnl = realized + unrealized;
  const base = equity - pnl;
  return { pnl, realized, unrealized, pct: base > 0.01 ? pnl / base : null };
}
