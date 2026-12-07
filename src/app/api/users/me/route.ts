import { z } from "zod";
import { json, route, requireUser, parseBody, HttpError } from "@/lib/server/http";
import { sql } from "@/lib/server/db";
import { BUILTIN_AVATAR_RE } from "@/lib/avatars";

const Body = z.object({
  username: z.string().regex(/^[a-zA-Z0-9_]{3,20}$/, "3–20 letters, numbers or underscores").optional(),
  display_name: z.string().trim().max(40).nullable().optional(),
  bio: z.string().trim().max(280).nullable().optional(),
  avatar_url: z
    .union([z.string().url().max(500).regex(/^https:\/\//, "Must be an https link"), z.string().regex(BUILTIN_AVATAR_RE)])
    .nullable()
    .optional()
    .or(z.literal("")),
  x_handle: z.string().regex(/^[A-Za-z0-9_]{1,15}$/, "Invalid X handle").nullable().optional().or(z.literal("")),
});

export const PATCH = route(async (req: Request) => {
  const user = await requireUser();
  const b = await parseBody(req, Body);
  if (b.username && b.username.toLowerCase() !== user.username.toLowerCase()) {
    const taken = await sql`select 1 from users where lower(username) = lower(${b.username}) and id <> ${user.id}`;
    if (taken.length) throw new HttpError(409, "That username is taken.");
  }
  await sql`
    update users set
      username = coalesce(${b.username ?? null}, username),
      display_name = ${b.display_name === undefined ? sql`display_name` : b.display_name || null},
      bio = ${b.bio === undefined ? sql`bio` : b.bio || null},
      avatar_url = ${b.avatar_url === undefined ? sql`avatar_url` : b.avatar_url || null},
      x_handle = ${b.x_handle === undefined ? sql`x_handle` : b.x_handle || null},
      onboarded = true,
      updated_at = now()
    where id = ${user.id}`;
  return json({ ok: true });
});
