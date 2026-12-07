import { json, route } from "@/lib/server/http";
import { getSessionUser } from "@/lib/server/session";
import { sql } from "@/lib/server/db";

export const GET = route(async () => {
  const user = await getSessionUser();
  if (!user) return json({ user: null });
  const [{ count }] = await sql<{ count: number }[]>`
    select count(*)::int as count from notifications where user_id = ${user.id} and read_at is null`;
  return json({ user: { ...user, unread_notifications: count } });
});
