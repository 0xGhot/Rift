import nacl from "tweetnacl";
import bs58 from "bs58";
import { z } from "zod";
import { json, route, parseBody, HttpError } from "@/lib/server/http";
import { consumeNonce, createSession } from "@/lib/server/session";
import { parseSignInMessage } from "@/lib/auth-message";
import { sql } from "@/lib/server/db";
import { serverEnv } from "@/lib/server/env";
import { randomAvatar } from "@/lib/avatars";
import { bindReferral } from "@/lib/server/rewards";

const Body = z.object({
  wallet: z.string().min(32).max(44),
  message: z.string().max(1000),
  signature: z.string().max(200),
  /** Invite code the visitor arrived with; only applied when this sign-in creates the account. */
  ref: z.string().regex(/^[a-z0-9]{4,16}$/i).optional(),
});

export const POST = route(async (req: Request) => {
  const { wallet, message, signature, ref } = await parseBody(req, Body);
  const pending = await consumeNonce();
  const parsed = parseSignInMessage(message);
  if (!pending || pending.wallet !== wallet || parsed.nonce !== pending.nonce || parsed.wallet !== wallet) {
    throw new HttpError(401, "Sign-in request expired. Please try again.", "bad_nonce");
  }
  if (parsed.host !== new URL(req.url).host) throw new HttpError(401, "Sign-in message was issued for another site.", "bad_host");
  let ok = false;
  try {
    ok = nacl.sign.detached.verify(new TextEncoder().encode(message), bs58.decode(signature), bs58.decode(wallet));
  } catch {
    ok = false;
  }
  if (!ok) throw new HttpError(401, "Signature verification failed.", "bad_signature");

  const isAdmin = serverEnv.adminWallets().includes(wallet);
  const fallbackName = `rift_${wallet.slice(0, 6).replace(/[^a-zA-Z0-9]/g, "")}`;
  const rows = await sql<{ id: string; is_suspended: boolean; created: boolean }[]>`
    insert into users (wallet_address, username, is_admin, avatar_url)
    values (${wallet}, ${fallbackName}, ${isAdmin}, ${randomAvatar()})
    on conflict (wallet_address) do update set is_admin = users.is_admin or excluded.is_admin,
      avatar_url = coalesce(users.avatar_url, excluded.avatar_url), updated_at = now()
    returning id, is_suspended, (xmax = 0) as created`;
  const user = rows[0];
  if (user.is_suspended) throw new HttpError(403, "This account is suspended.", "suspended");
  if (user.created && ref) await bindReferral(user.id, ref);
  await createSession(user.id, wallet);
  return json({ ok: true });
});
