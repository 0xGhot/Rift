import "server-only";

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing required environment variable ${name}`);
  return v;
}

export const serverEnv = {
  databaseUrl: () => required("DATABASE_URL"),
  sessionSecret: () => {
    const s = required("SESSION_SECRET");
    if (s.length < 32) throw new Error("SESSION_SECRET must be at least 32 characters");
    return new TextEncoder().encode(s);
  },
  solanaRpcUrl: () => process.env.SOLANA_RPC_URL || process.env.NEXT_PUBLIC_SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com",
  phoenixApiUrl: () => process.env.PHOENIX_API_URL || "https://perp-api.phoenix.trade",
  // Phoenix Flight builder code (optional). When set, orders carry RIFT's builder fee.
  phoenixBuilderAuthority: () => process.env.PHOENIX_BUILDER_AUTHORITY || null,
  phoenixBuilderFeeCollector: () => process.env.PHOENIX_BUILDER_FEE_COLLECTOR_TRADER || null,
  phoenixBuilderFeeBps: () => Number(process.env.PHOENIX_BUILDER_FEE_BPS || "0"),
  creatorRewardRate: () => {
    const r = Number(process.env.CREATOR_REWARD_RATE || "0.4");
    return Number.isFinite(r) && r >= 0 && r <= 1 ? r : 0.4;
  },
  // Jupiter prediction markets. The key is optional (keyless works at a low rate limit).
  jupiterApiKey: () => process.env.JUPITER_API_KEY || null,
  jupiterPredictionUrl: () => process.env.JUPITER_PREDICTION_URL || "https://api.jup.ag/prediction/v1",
  worldApiKey: () => process.env.WORLD_API_KEY || null,
  worldMetadataUrl: () => process.env.WORLD_METADATA_URL || "https://api.world.xyz",
  worldOrderUrl: () => process.env.WORLD_ORDER_URL || "https://quote-api.world.xyz",
  worldLanderUrl: () => process.env.WORLD_LANDER_URL || "https://lander.world.xyz",
  adminWallets: () => (process.env.ADMIN_WALLETS || "").split(",").map((s) => s.trim()).filter(Boolean),
};
