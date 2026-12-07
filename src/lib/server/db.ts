import "server-only";
import postgres from "postgres";
import { serverEnv } from "./env";

declare global {
  var __riftSql: ReturnType<typeof postgres> | undefined;
}

function create() {
  return postgres(serverEnv.databaseUrl(), {
    max: 10,
    idle_timeout: 20,
    // Supabase's transaction pooler does not support prepared statements.
    prepare: false,
    types: {
      // Return numerics as JS numbers (values here are prices/amounts, not money ledgers needing bigdecimal).
      numeric: { to: 1700, from: [1700], serialize: (x: number) => String(x), parse: (x: string) => Number(x) },
    },
  });
}

export const sql = globalThis.__riftSql ?? (globalThis.__riftSql = create());
