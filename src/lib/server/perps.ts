import "server-only";
import { PublicKey } from "@solana/web3.js";
import { sql } from "./db";
import { serverEnv } from "./env";
import { HttpError } from "./http";
import { notify } from "./posts";
import { getPositions, getPerpMarket, PHOENIX_PROGRAM_ID } from "@/lib/phoenix/server";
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

async function findOpenPosition(wallet: string, symbol: string, direction: "long" | "short") {
  for (let i = 0; i < 6; i++) {
    const open = await getPositions(wallet, "open");
    const hit = open
      .filter((p) => p.marketSymbol.replace(/-PERP$/, "") === symbol && p.side === direction)
      .sort((a, b) => Date.parse(b.openedAt) - Date.parse(a.openedAt))[0];
    if (hit) return hit;
    await new Promise((r) => setTimeout(r, 1500));
  }
  return null;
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
};

/**
 * Verifies an opened position end to end: the transaction succeeded on-chain,
 * was signed by the user and hit Phoenix, and Phoenix reports the position.
 * Idempotent on signature.
 */
export async function confirmOpen(user: { id: string; wallet_address: string }, signature: string, intent: OpenIntent) {
  await assertTxOwner(user.id, signature);
  const existing = await sql<{ id: string }[]>`select id from trades where execution_id = ${signature}`;
  if (existing[0]) return { status: "verified" as const, tradeId: existing[0].id };

  await verifyTransaction(signature, user.wallet_address, [PHOENIX_PROGRAM_ID]);
  await recordTx(user.id, signature, "perp_open", "phoenix", "confirmed", intent);

  const market = await getPerpMarket(intent.symbol);
  const pos = await findOpenPosition(user.wallet_address, market.symbol, intent.direction);
  if (!pos) return { status: "indexing" as const };

  const size = sizeOf(pos);
  const entry = Number(pos.avgEntryPrice);
  const notional = size * entry;

  // Same Phoenix position already tracked → this was an increase; refresh the row.
  const tracked = await sql<{ id: string }[]>`select id from trades where provider_position_id = ${pos.positionId}`;
  if (tracked[0]) {
    await sql`update trades set size_base = ${size}, entry_price = ${entry}, position_size = ${notional},
              collateral = collateral + ${intent.collateral}, updated_at = now() where id = ${tracked[0].id}`;
    return { status: "verified" as const, tradeId: tracked[0].id };
  }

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
        take_profit, stop_loss, status, opened_at)
      values (${user.id}, ${thesisId ? (intent.postId ?? null) : null}, ${thesisId}, ${copiedFrom?.id ?? null}, ${market.symbol}, ${intent.direction}, ${signature},
        ${pos.positionId}, ${pos.subaccountIndex}, ${notional}, ${size}, ${intent.collateral}, ${intent.leverage}, ${entry},
        ${intent.takeProfit ?? null}, ${intent.stopLoss ?? null}, 'open', ${pos.openedAt})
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
  return { status: "verified" as const, tradeId };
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

/**
 * Reconciles RIFT's open trades with Phoenix. Positions that Phoenix reports
 * as closed (manual close, TP/SL, liquidation, ADL) are finalized with
 * Phoenix's realized PnL, exit price and fees. Returns closed trade ids.
 */
export async function syncUserTrades(userId: string, wallet: string, attempts = 1): Promise<string[]> {
  const open = await sql<{ id: string; provider_position_id: string | null; market_id: string; direction: string; post_id: string | null }[]>`
    select id, provider_position_id, market_id, direction, post_id from trades where user_id = ${userId} and status = 'open'`;
  if (!open.length) return [];
  const closedIds: string[] = [];
  for (let i = 0; i < attempts; i++) {
    const [openPos, closedPos] = await Promise.all([getPositions(wallet, "open"), getPositions(wallet, "closed")]);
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
      await sql`
        update trades set status = ${status}, exit_price = ${c.avgExitPrice != null ? Number(c.avgExitPrice) : null},
          realized_pnl = ${Number(c.netPnl)}, fees = ${Number(c.fees)}, closed_at = ${c.closedAt ?? new Date().toISOString()},
          updated_at = now()
        where id = ${t.id} and status = 'open'`;
      closedIds.push(t.id);
      await notify(userId, null, "position_event", t.id);
    }
    if (closedIds.length || i === attempts - 1) break;
    await new Promise((r) => setTimeout(r, 2000));
  }
  return closedIds;
}
