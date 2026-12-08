export type PredictionStatus = "open" | "closed" | "resolved" | "cancelled";

/** One binary YES/NO market. Prices are in dollars per contract (0..1); a winning contract pays $1. */
export type PredictionMarket = {
  provider: "jupiter";
  /** Where the market's liquidity comes from, e.g. "polymarket". */
  venue: string;
  ticker: string;
  eventTicker: string;
  eventTitle: string | null;
  title: string;
  subtitle: string | null;
  yesLabel: string;
  noLabel: string;
  imageUrl: string | null;
  category: string | null;
  status: PredictionStatus;
  result: "yes" | "no" | null;
  /** Implied YES probability (0..1): midpoint of the YES buy and sell prices. */
  yesPrice: number | null;
  yesBid: number | null;
  yesAsk: number | null;
  noBid: number | null;
  noAsk: number | null;
  /** Lifetime volume in USD. */
  volume: number | null;
  /** Close time in ms. */
  closeTime: number;
  rules: string[];
  settlementSources: { name: string; url?: string | null }[];
};

export type PredictionEvent = {
  provider: "jupiter";
  ticker: string;
  title: string;
  subtitle: string | null;
  category: string | null;
  imageUrl: string | null;
  volume: number | null;
  volume24h: number | null;
  markets: PredictionMarket[];
};

export type ProbabilityPoint = { time: number; probability: number };

export type PredictionPosition = {
  positionPubkey: string;
  marketTicker: string;
  eventTicker: string | null;
  title: string;
  eventTitle: string | null;
  outcome: "yes" | "no";
  shares: number;
  avgPrice: number;
  costUsd: number;
  markPrice: number | null;
  /** Best price you could sell at right now, per contract. */
  sellPrice: number | null;
  valueUsd: number | null;
  pnlUsd: number | null;
  /** What the position pays if it wins ($1 per contract). */
  payoutUsd: number;
  marketStatus: string;
  marketResult: "yes" | "no" | null;
  claimable: boolean;
  claimed: boolean;
  claimedUsd: number;
  openOrders: number;
  imageUrl: string | null;
};

/** An unsigned order transaction built by Jupiter, plus what it will do. */
export type PredictionOrderBuild = {
  transaction: string;
  /** Opaque object Jupiter needs back with the signed transaction. */
  context: Record<string, unknown> | null;
  contracts: number;
  costUsd: number;
  feeUsd: number;
  avgPrice: number | null;
  payoutUsd: number;
};
