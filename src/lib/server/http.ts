import "server-only";
import { NextResponse, connection } from "next/server";
import { ZodError, type ZodType } from "zod";
import { getSessionUser, type SessionUser } from "./session";

export class HttpError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

export function json<T>(data: T, init?: number | ResponseInit) {
  return NextResponse.json(data, typeof init === "number" ? { status: init } : init);
}

export async function requireUser(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) throw new HttpError(401, "Connect and sign in with your wallet first.", "unauthenticated");
  return user;
}

export async function requireAdmin(): Promise<SessionUser> {
  const user = await requireUser();
  if (!user.is_admin) throw new HttpError(403, "Admins only.", "forbidden");
  return user;
}

export async function parseBody<T>(req: Request, schema: ZodType<T>): Promise<T> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new HttpError(400, "Request body must be JSON.");
  }
  return schema.parse(raw);
}

/** Wrap a route handler with consistent error handling. */
export function route<Args extends unknown[]>(handler: (...args: Args) => Promise<Response>) {
  return async (...args: Args): Promise<Response> => {
    // API responses depend on live provider data and the session: never prerender them.
    await connection();
    try {
      return await handler(...args);
    } catch (err) {
      if (err instanceof HttpError) return json({ error: err.message, code: err.code }, err.status);
      if (err instanceof ZodError) {
        const msg = err.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ");
        return json({ error: msg, code: "invalid_input" }, 400);
      }
      console.error("[rift] unhandled route error", err);
      return json({ error: "Something went wrong. Please try again.", code: "internal" }, 500);
    }
  };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Validates a route id so malformed ids 404 instead of reaching Postgres. */
export function uuidParam(id: string, what = "Callout") {
  if (!UUID_RE.test(id)) throw new HttpError(404, `${what} not found.`);
  return id;
}
