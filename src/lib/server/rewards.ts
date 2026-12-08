import "server-only";
import { randomBytes } from "node:crypto";
import type { TransactionSql } from "postgres";
import { sql } from "./db";
import { notify } from "./posts";
import { REWARDS, creatorShare } from "@/lib/rewards";
import type { PhoenixPositionSummary } from "@/lib/phoenix/types";

// eslint-disable-next-line @typescript-eslint/no-empty-object-type
type Tx = TransactionSql<{}>;

/**
 * Opens the reward rows a trade will settle into: the caller's (if it copies someone's play) and
 * the referrer's (if the trader was invited within the referral window). Amounts are set at close.
 */
export async function accrueOnOpen(
  tx: Tx,
  t: { tradeId: string; traderId: string; bps: number; openNotional: number; copiedFrom: { id: string; user_id: string } | null },
) {
  if (!(t.bps > 0)) return;
  const fee = (t.openNotional * t.bps) / 10_000;
  if (t.copiedFrom && t.copiedFrom.user_id !== t.traderId) {
    await tx`
      insert into rewards (user_id, kind, trade_id, trader_id, post_id, fee_bps, open_notional, eligible_fee)
      values (${t.copiedFrom.user_id}, 'creator', ${t.tradeId}, ${t.traderId}, ${t.copiedFrom.id}, ${t.bps}, ${t.openNotional}, ${fee})
      on conflict do nothing`;
  }
  await tx`
    insert into rewards (user_id, kind, trade_id, trader_id, fee_bps, open_notional, eligible_fee)
    select u.referred_by, 'referral', ${t.tradeId}, u.id, ${t.bps}, ${t.openNotional}, ${fee}
    from users u
    where u.id = ${t.traderId} and u.referred_by is not null
      and u.referred_at > now() - make_interval(months => ${REWARDS.referralMonths})
    on conflict do nothing`;
}

/**
 * Settles a closed trade's rewards from Phoenix's final position: the fee RIFT charged on the open
 * leg, plus the close leg when the closing order carried RIFT's builder code (closed in RIFT, or a
 * TP/SL RIFT placed; not liquidations, ADL or closes made on Phoenix directly). Idempotent.
 */
export async function settleOnClose(tradeId: string, pos: PhoenixPositionSummary) {
  const [t] = await sql<
    { user_id: string; collateral: number | null; opened_at: Date; closed_at: Date | null; close_reason: string | null;
      close_signature: string | null; builder_fee_bps: number | null; copied_from_post_id: string | null }[]
  >`select user_id, collateral, opened_at, closed_at, close_reason, close_signature, builder_fee_bps, copied_from_post_id
    from trades where id = ${tradeId}`;
  if (!t || !(Number(t.builder_fee_bps) > 0)) return;
  const bps = Number(t.builder_fee_bps);

  const openNotional = (Number(pos.entrySize) || 0) * (Number(pos.avgEntryPrice) || 0);
  const riftClosed =
    (t.close_reason === "closed" && Boolean(t.close_signature)) || t.close_reason === "takeProfit" || t.close_reason === "stopLoss";
  const closeNotional = riftClosed ? (Number(pos.exitSize) || 0) * (Number(pos.avgExitPrice) || 0) : 0;
  const fee = ((openNotional + closeNotional) * bps) / 10_000;
  const roi = t.collateral ? Number(pos.netPnl) / Number(t.collateral) : 0;
  const heldMs = (t.closed_at ? new Date(t.closed_at).getTime() : Date.now()) - new Date(t.opened_at).getTime();
  const eligible = heldMs >= REWARDS.minHoldMs && openNotional >= REWARDS.minNotionalUsd;
  const ineligible = heldMs < REWARDS.minHoldMs ? "Closed within 2 minutes" : `Under $${REWARDS.minNotionalUsd} position`;
  const claimableAt = new Date(Date.now() + REWARDS.holdDays * 86_400_000).toISOString();

  const settled = await sql.begin(async (tx) => {
    const out: { id: string; user_id: string; amount: number }[] = [];
    const settle = async (kind: string, share: number, note: string | null) => {
      const amount = fee * share;
      const rows = await tx<{ id: string; user_id: string; amount: number }[]>`
        update rewards set open_notional = ${openNotional}, close_notional = ${closeNotional}, eligible_fee = ${fee},
          roi = ${roi}, share = ${share}, amount = ${amount}, note = ${note},
          status = ${amount > 0 ? "pending" : "void"}, claimable_at = ${amount > 0 ? claimableAt : null}, settled_at = now()
        where trade_id = ${tradeId} and kind = ${kind} and status = 'accruing'
        returning id, user_id, amount`;
      out.push(...rows);
      return rows.length > 0;
    };

    const isCopy = await settle("creator", eligible ? creatorShare(roi) : 0, !eligible ? ineligible : roi <= 0 ? "Copy closed at a loss" : null);
    await settle("referral", eligible ? REWARDS.referralShare : 0, eligible ? null : ineligible);

    // A copy of someone else's play that lost: the copier gets cashback instead of the caller earning.
    if (isCopy && eligible && roi <= 0 && fee > 0) {
      const rows = await tx<{ id: string; user_id: string; amount: number }[]>`
        insert into rewards (user_id, kind, trade_id, trader_id, post_id, fee_bps, open_notional, close_notional,
          eligible_fee, roi, share, amount, status, claimable_at, settled_at)
        values (${t.user_id}, 'tail_rebate', ${tradeId}, ${t.user_id}, ${t.copied_from_post_id}, ${bps}, ${openNotional},
          ${closeNotional}, ${fee}, ${roi}, ${REWARDS.tailRebateShare}, ${fee * REWARDS.tailRebateShare}, 'pending', ${claimableAt}, now())
        on conflict do nothing returning id, user_id, amount`;
      out.push(...rows);
    }
    return out;
  });

  for (const r of settled) if (r.amount > 0) await notify(r.user_id, null, "reward", r.id);
}

/** Settled rewards past their hold become claimable. Cheap; run before reading balances. */
export async function releaseHeld() {
  await sql`update rewards set status = 'claimable' where status = 'pending' and claimable_at <= now()`;
}

const CODE_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
/** The user's invite code, created on first use. */
export async function referralCode(userId: string): Promise<string> {
  const [u] = await sql<{ referral_code: string | null }[]>`select referral_code from users where id = ${userId}`;
  if (u?.referral_code) return u.referral_code;
  for (let i = 0; i < 5; i++) {
    const code = Array.from(randomBytes(8), (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("");
    try {
      const rows = await sql<{ referral_code: string }[]>`
        update users set referral_code = coalesce(referral_code, ${code}) where id = ${userId} returning referral_code`;
      return rows[0].referral_code;
    } catch {
      /* code collision: try another */
    }
  }
  throw new Error("Couldn't create a referral code");
}

/** Binds a brand-new account to the person who invited it. Never overwrites an existing referrer. */
export async function bindReferral(userId: string, code: string) {
  await sql`
    update users u set referred_by = r.id, referred_at = now()
    from users r
    where u.id = ${userId} and u.referred_by is null and r.referral_code = ${code.toLowerCase()} and r.id <> u.id`;
}
