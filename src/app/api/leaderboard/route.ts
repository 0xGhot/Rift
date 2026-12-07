import { json, route } from "@/lib/server/http";
import { getSessionUser } from "@/lib/server/session";
import { leaderboard } from "@/lib/server/stats";

export const GET = route(async (req: Request) => {
  const p = new URL(req.url).searchParams;
  const w = (["24h", "7d", "30d", "all"].includes(p.get("window") || "") ? p.get("window") : "7d") as "24h" | "7d" | "30d" | "all";
  const m = (["pnl", "roi", "winrate", "predictions"].includes(p.get("metric") || "") ? p.get("metric") : "pnl") as
    | "pnl" | "roi" | "winrate" | "predictions";
  const viewer = await getSessionUser();
  return json({ rows: await leaderboard(w, m, viewer?.id ?? null) });
});
