import { json, route } from "@/lib/server/http";
import { listEvents, listCategories, searchEvents, worldConfigured } from "@/lib/world/server";

export const GET = route(async (req: Request) => {
  if (!worldConfigured()) return json({ configured: false, events: [], categories: [] });
  const p = new URL(req.url).searchParams;
  const q = p.get("q");
  const [events, categories] = await Promise.all([
    q ? searchEvents(q) : listEvents({ category: p.get("category"), limit: 40 }),
    listCategories().catch(() => []),
  ]);
  return json({ configured: true, events, categories });
});
