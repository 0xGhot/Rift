/**
 * Plays rewards schedule. Every reward is a share of the builder fee RIFT actually charged on the
 * trade, so payouts can never exceed what a trade paid: copying yourself from another wallet
 * always loses money.
 */
export const REWARDS = {
  /** Caller's share once the copier makes ≥ 100% on margin (any leverage). */
  maxCreatorShare: 0.5,
  /** Caller's share for a barely profitable copy; scales linearly up to the max at 100%. */
  baseCreatorShare: 0.15,
  /** Cashback to a copier whose copy closes at a loss (the caller earns nothing then). */
  tailRebateShare: 0.1,
  /** Referrer's share of every trade by someone they invited. */
  referralShare: 0.1,
  referralMonths: 12,
  /** Settled rewards wait this long before they can be paid, to catch abuse. */
  holdDays: 7,
  /** A copy counts only if it stayed open this long and was at least this big. */
  minHoldMs: 2 * 60_000,
  minNotionalUsd: 10,
} as const;

/** Caller's share of the fee from a copier's return on margin (0.4 = +40%). */
export function creatorShare(roi: number): number {
  if (!(roi > 0)) return 0;
  if (roi >= 1) return REWARDS.maxCreatorShare;
  return REWARDS.baseCreatorShare + (REWARDS.maxCreatorShare - REWARDS.baseCreatorShare) * roi;
}
