import "server-only";
import { HttpError } from "./http";

// Simple in-memory fixed-window limiter (per server instance). Adequate for an
// MVP on a single region; swap for Redis/Upstash for multi-instance deployments.
const buckets = new Map<string, { count: number; resetAt: number }>();

export function rateLimit(key: string, limit: number, windowMs: number) {
  const now = Date.now();
  const b = buckets.get(key);
  if (!b || b.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return;
  }
  b.count += 1;
  if (b.count > limit) throw new HttpError(429, "Slow down a little and try again shortly.", "rate_limited");
  if (buckets.size > 50_000) {
    for (const [k, v] of buckets) if (v.resetAt <= now) buckets.delete(k);
  }
}
