import { randomBytes } from "node:crypto";
import { PublicKey } from "@solana/web3.js";
import { json, route, HttpError } from "@/lib/server/http";
import { setNonce } from "@/lib/server/session";
import { rateLimit } from "@/lib/server/ratelimit";
import { buildSignInMessage } from "@/lib/auth-message";

export const POST = route(async (req: Request) => {
  const { wallet } = (await req.json().catch(() => ({}))) as { wallet?: string };
  try {
    new PublicKey(wallet || "");
  } catch {
    throw new HttpError(400, "Invalid wallet address.");
  }
  rateLimit(`nonce:${req.headers.get("x-forwarded-for") || "local"}`, 30, 60_000);
  const nonce = randomBytes(16).toString("hex");
  const issuedAt = new Date().toISOString();
  const host = new URL(req.url).host;
  await setNonce(nonce, wallet!);
  return json({ message: buildSignInMessage({ host, wallet: wallet!, nonce, issuedAt }) });
});
