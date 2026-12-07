import { json, route } from "@/lib/server/http";
import { getMarkPrices } from "@/lib/phoenix/server";

export const GET = route(async () => json({ prices: await getMarkPrices(), at: Date.now() }));
