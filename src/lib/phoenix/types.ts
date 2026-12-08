export type SerializedIx = {
  programId: string;
  keys: { pubkey: string; isSigner: boolean; isWritable: boolean }[];
  /** base64 */
  data: string;
};

export type PerpMarket = {
  symbol: string;
  name: string;
  description: string | null;
  logoUri: string | null;
  category: "crypto" | "stocks" | "commodities" | "fx";
  featured: boolean;
  status: string;
  afterHours: boolean;
  maxLeverage: number;
  /** Maintenance margin as a share of notional, when Phoenix publishes it. */
  maintenanceMarginRate: number | null;
  isolatedOnly: boolean;
  takerFee: number;
  makerFee: number;
  fundingIntervalSeconds: number;
  markPrice: number | null;
  oraclePrice: number | null;
  change24h: number | null;
  openInterestBase: number | null;
  openInterestUsd: number | null;
  volume24hUsd: number | null;
  fundingRate: number | null;
  fundingRate8h: number | null;
  fundingRateAnnual: number | null;
  statsAt: number | null;
};

export type Candle = { time: number; open: number; high: number; low: number; close: number; volume: number };

export type PhoenixPositionSummary = {
  positionId: string;
  userPubkey: string;
  subaccountIndex: number;
  marketSymbol: string;
  side: "long" | "short";
  status: string;
  openedAt: string;
  entrySize: string;
  avgEntryPrice: string;
  exitSize: string;
  peakSize: string;
  realizedPnl: string;
  fundingPayment: string;
  fees: string;
  netPnl: string;
  complete: boolean;
  avgExitPrice?: string | null;
  closeReason?: string | null;
  closedAt?: string | null;
};

export type TraderAccountStatus = {
  registered: boolean;
  crossCollateral: number;
  withdrawable: number;
  unrealizedPnl: number;
  portfolioValue: number;
  liquidationPrices: Record<string, number>;
};
