import "server-only";
import { cookies } from "next/headers";
import { SignJWT, jwtVerify } from "jose";
import { serverEnv } from "./env";
import { sql } from "./db";

const SESSION_COOKIE = "rift_session";
const NONCE_COOKIE = "rift_nonce";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7;

export type SessionUser = {
  id: string;
  wallet_address: string;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
  is_admin: boolean;
  is_suspended: boolean;
  onboarded: boolean;
};

export async function createSession(userId: string, wallet: string) {
  const token = await new SignJWT({ wallet })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime(`${SESSION_TTL_SECONDS}s`)
    .sign(serverEnv.sessionSecret());
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
}

export async function clearSession() {
  const jar = await cookies();
  jar.delete(SESSION_COOKIE);
}

export async function getSessionUser(): Promise<SessionUser | null> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, serverEnv.sessionSecret());
    if (!payload.sub) return null;
    const rows = await sql<SessionUser[]>`
      select id, wallet_address, username, display_name, avatar_url, is_admin, is_suspended, onboarded
      from users where id = ${payload.sub} and wallet_address = ${String(payload.wallet)}`;
    const user = rows[0];
    if (!user || user.is_suspended) return null;
    return user;
  } catch {
    return null;
  }
}

export async function setNonce(nonce: string, wallet: string) {
  const token = await new SignJWT({ nonce, wallet })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(serverEnv.sessionSecret());
  const jar = await cookies();
  jar.set(NONCE_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/api/auth",
    maxAge: 300,
  });
}

export async function consumeNonce(): Promise<{ nonce: string; wallet: string } | null> {
  const jar = await cookies();
  const token = jar.get(NONCE_COOKIE)?.value;
  jar.delete({ name: NONCE_COOKIE, path: "/api/auth" });
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, serverEnv.sessionSecret());
    return { nonce: String(payload.nonce), wallet: String(payload.wallet) };
  } catch {
    return null;
  }
}
