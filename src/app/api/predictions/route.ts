import { json, route } from "@/lib/server/http";
import { listEvents, listCategories, searchEvents } from "@/lib/predictions/jupiter";

export const GET = route(async (req: Request) => {
  const p = new URL(req.url).searchParams;
  const q = p.get("q");
  const [events, categories] = await Promise.all([
    q ? searchEvents(q) : listEvents({ category: p.get("category"), limit: 30 }),
    listCategories(),
  ]);
  return json({ events, categories });
});
