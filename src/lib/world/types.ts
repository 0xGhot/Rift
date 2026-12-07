export type PredictionStatus = "upcoming" | "open" | "closed" | "resolved" | "cancelled";

export type PredictionMarket = {
  provider: "world";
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
  rawStatus: string;
  result: string | null;
  /** Implied YES probability (0..1) from the order book mid, when available. */
  yesPrice: number | null;
  yesBid: number | null;
  yesAsk: number | null;
  noBid: number | null;
  noAsk: number | null;
  volume: number | null;
  volume24h: number | null;
  uniqueTraders: number | null;
  closeTime: number;
  expirationTime: number;
  rules: string[];
  settlementSources: { name: string; url?: string | null }[];
  yesMint: string | null;
  noMint: string | null;
};

export type PredictionEvent = {
  provider: "world";
  ticker: string;
  title: string;
  subtitle: string | null;
  category: string | null;
  imageUrl: string | null;
  mutuallyExclusive: boolean;
  volume: number | null;
  volume24h: number | null;
  uniqueTraders: number | null;
  markets: PredictionMarket[];
};

export type ProbabilityPoint = { time: number; probability: number };

export type PredictionPosition = {
  marketTicker: string;
  eventTicker: string;
  title: string;
  outcome: "yes" | "no";
  shares: number;
  avgPrice: number;
  costUsd: number;
  markPrice: number | null;
  valueUsd: number | null;
  pnlUsd: number | null;
  status: string;
  imageUrl: string | null;
};
