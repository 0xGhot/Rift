import { json, route } from "@/lib/server/http";
import { getProbabilityHistory } from "@/lib/predictions/jupiter";

type Ctx = { params: Promise<{ ticker: string }> };
const RANGES: Record<string, number> = { "6H": 6 * 3600, "1D": 86_400, "1W": 7 * 86_400 };

export const GET = route(async (req: Request, ctx: Ctx) => {
  const { ticker } = await ctx.params;
  const range = new URL(req.url).searchParams.get("range") || "1W";
  return json({ points: await getProbabilityHistory(decodeURIComponent(ticker), RANGES[range] ?? RANGES["1W"]) });
});
