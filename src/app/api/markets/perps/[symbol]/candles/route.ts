import { json, route, HttpError } from "@/lib/server/http";
import { getCandles } from "@/lib/phoenix/server";

type Ctx = { params: Promise<{ symbol: string }> };

const RANGES: Record<string, { tf: "5m" | "15m" | "1h" | "4h" | "1d"; ms: number }> = {
  "4H": { tf: "5m", ms: 4 * 3600_000 },
  "1D": { tf: "15m", ms: 86_400_000 },
  "1W": { tf: "1h", ms: 7 * 86_400_000 },
  "1Y": { tf: "1d", ms: 365 * 86_400_000 },
  All: { tf: "1d", ms: 5 * 365 * 86_400_000 },
};

export const GET = route(async (req: Request, ctx: Ctx) => {
  const { symbol } = await ctx.params;
  const range = new URL(req.url).searchParams.get("range") || "1D";
  const r = RANGES[range];
  if (!r) throw new HttpError(400, "Unknown range.");
  const end = Date.now();
  return json({ candles: await getCandles(symbol, r.tf, end - r.ms, end), timeframe: r.tf });
});
