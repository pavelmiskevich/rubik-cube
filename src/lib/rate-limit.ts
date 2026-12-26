import { headers } from "next/headers";

/**
 * Best-effort, in-process rate limiter.
 *
 * Counters live in the memory of a single Node process, so they reset on
 * restart and are not shared between instances. It is enough to blunt
 * credential stuffing against a single-container deployment; a multi-instance
 * setup needs a shared store (Redis) instead.
 */
type Bucket = { count: number; expiresAt: number };

/*
  One map per process, not per module instance. Next bundles route handlers
  and page server actions into separate layers, each with its own copy of this
  module: a map in module scope gave the login endpoint and the login form two
  independent counters, doubling an attacker's budget (#101). Kept on
  globalThis in production too — that is the point; the Prisma client is
  cached the same way since #215.
*/
const globalForRateLimit = globalThis as unknown as {
  rateLimitBuckets?: Map<string, Bucket>;
};
const buckets = (globalForRateLimit.rateLimitBuckets ??= new Map<string, Bucket>());

/**
 * Soft cap: past it, a new key first sweeps out expired windows. Live
 * windows are never evicted — otherwise a flood of junk keys would lift a
 * block — so under such a flood the map still grows (TECHDEBT, rate limiter).
 */
const MAX_BUCKETS = 10_000;

function sweep(now: number) {
  for (const [key, bucket] of buckets) {
    if (bucket.expiresAt <= now) buckets.delete(key);
  }
}

export type RateLimitResult = { allowed: boolean; retryAfterMs: number };

export function rateLimit(
  key: string,
  { limit, windowMs }: { limit: number; windowMs: number }
): RateLimitResult {
  const now = Date.now();
  const bucket = buckets.get(key);

  if (!bucket || bucket.expiresAt <= now) {
    if (buckets.size >= MAX_BUCKETS) sweep(now);
    buckets.set(key, { count: 1, expiresAt: now + windowMs });
    return { allowed: true, retryAfterMs: 0 };
  }

  if (bucket.count >= limit) {
    return { allowed: false, retryAfterMs: bucket.expiresAt - now };
  }

  bucket.count += 1;
  return { allowed: true, retryAfterMs: 0 };
}

/** Одно окно в наборе для {@link rateLimitAll}. */
export type RateLimitWindow = { key: string; limit: number; windowMs: number };

function liveBucket(key: string, now: number): Bucket | undefined {
  const bucket = buckets.get(key);
  return bucket && bucket.expiresAt > now ? bucket : undefined;
}

function spendOne(key: string, windowMs: number, now: number): void {
  const bucket = buckets.get(key);
  if (!bucket || bucket.expiresAt <= now) {
    if (buckets.size >= MAX_BUCKETS) sweep(now);
    buckets.set(key, { count: 1, expiresAt: now + windowMs });
    return;
  }
  bucket.count += 1;
}

/**
 * Несколько окон за один проход с единым `Date.now()`: сначала все окна
 * проверяются без траты, и только если разрешены все, тратятся все. Отказ
 * одного окна не сжигает квоту остальных; отказ возвращает максимальный
 * `retryAfterMs` среди отказавших окон (#223).
 */
export function rateLimitAll(windows: readonly RateLimitWindow[]): RateLimitResult {
  const now = Date.now();
  let retryAfterMs = 0;
  for (const { key, limit } of windows) {
    const live = liveBucket(key, now);
    if (live && live.count >= limit) {
      retryAfterMs = Math.max(retryAfterMs, live.expiresAt - now);
    }
  }
  if (retryAfterMs > 0) return { allowed: false, retryAfterMs };

  for (const { key, windowMs } of windows) spendOne(key, windowMs, now);
  return { allowed: true, retryAfterMs: 0 };
}

/*
  The three calls below split rateLimit() in two, for limits that count only
  failures: check before the attempt without spending it, record the failure
  after. A success then costs nothing, and can clear its own counter.
*/

/**
 * Whether `key` has used up `limit` failures in its current window. Spends
 * nothing. `reserved` adds attempts already in flight — not failures yet, but
 * they hold the same budget (#214: a concurrent wave used the limit before the
 * first failure was known).
 */
export function checkLimit(
  key: string,
  { limit, reserved = 0 }: { limit: number; reserved?: number }
): RateLimitResult {
  const now = Date.now();
  const bucket = buckets.get(key);
  const live = bucket && bucket.expiresAt > now ? bucket : undefined;
  if ((live ? live.count : 0) + reserved < limit) {
    return { allowed: true, retryAfterMs: 0 };
  }
  return { allowed: false, retryAfterMs: live ? live.expiresAt - now : 0 };
}

/** Count one failure against `key`; the window opens with the first one. */
export function recordFailure(key: string, { windowMs }: { windowMs: number }): void {
  const now = Date.now();
  const bucket = buckets.get(key);
  if (!bucket || bucket.expiresAt <= now) {
    if (buckets.size >= MAX_BUCKETS) sweep(now);
    buckets.set(key, { count: 1, expiresAt: now + windowMs });
    return;
  }
  bucket.count += 1;
}

/** Forget `key`'s failures — after a success that proves the caller legitimate. */
export function resetLimit(key: string): void {
  buckets.delete(key);
}

/**
 * Caller IP as reported by the reverse proxy.
 *
 * `x-forwarded-for` is a comma-separated chain (`client, proxy1, proxy2`), so
 * only the left-most entry is the original client. The header is trivially
 * spoofable when the app is exposed directly — it is only trustworthy because
 * Caddy rewrites it in front of the app.
 */
export async function getClientIp(): Promise<string> {
  const headerList = await headers();

  const forwarded = headerList.get("x-forwarded-for");
  const client = forwarded?.split(",")[0]?.trim();
  if (client) return client;

  return headerList.get("x-real-ip")?.trim() || "unknown";
}
