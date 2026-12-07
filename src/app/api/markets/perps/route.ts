import { json, route } from "@/lib/server/http";
import { listPerpMarkets } from "@/lib/phoenix/server";

export const GET = route(async () => json({ markets: await listPerpMarkets() }));
