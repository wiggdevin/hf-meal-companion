// Shared Postgres-backed fixed-window rate limiter; local map caches only refused keys (never allows).
// Default policy is fail_closed (503); fail_open is restricted to reviewed cheap owner-only GETs.
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminClient } from "@/lib/server/admin";
import { HttpError } from "@/lib/server/auth";

type LimiterFailurePolicy = "fail_closed" | "fail_open";
export const DEFAULT_FAILURE_POLICY: LimiterFailurePolicy = "fail_closed";
const UNAVAILABLE_RETRY_SECONDS = 5;

type RateLimitHit = { allowed: boolean; remaining: number; resetAt: number };
export type RateLimitStore = { hit(key: string, limit: number, windowSeconds: number): Promise<RateLimitHit> };

/** HttpError carrying a Retry-After header value consumed by `jsonError`. */
export class RetryableHttpError extends HttpError {
  constructor(status: number, code: string, message: string, public retryAfterSeconds: number, options?: { cause?: unknown }) {
    super(status, code, message, options);
  }
}

export function dbRateLimitStore(client: () => SupabaseClient = adminClient): RateLimitStore {
  return {
    async hit(key, limit, windowSeconds) {
      const { data, error } = await client().rpc("rate_limit_hit", { p_key: key, p_limit: limit, p_window_seconds: windowSeconds });
      if (error) throw new Error(`rate_limit_hit failed: ${error.message}`);
      const row = (Array.isArray(data) ? data[0] : data) as { allowed?: unknown; remaining?: unknown; reset_at?: unknown } | undefined;
      const resetAt = typeof row?.reset_at === "string" ? Date.parse(row.reset_at) : NaN;
      if (typeof row?.allowed !== "boolean" || typeof row.remaining !== "number" || !Number.isFinite(resetAt)) {
        throw new Error("rate_limit_hit returned an unexpected row");
      }
      return { allowed: row.allowed, remaining: row.remaining, resetAt };
    },
  };
}

export function memoryRateLimitStore(): RateLimitStore & { clear(): void } {
  const windows = new Map<string, { resetAt: number; count: number }>();
  return {
    async hit(key, limit, windowSeconds) {
      const now = Date.now();
      const current = windows.get(key);
      const open = current !== undefined && now < current.resetAt;
      const resetAt = open ? current.resetAt : now + windowSeconds * 1000;
      const count = open ? Math.min(current.count, limit) + 1 : 1;
      windows.set(key, { resetAt, count });
      return { allowed: count <= limit, remaining: Math.max(limit - count, 0), resetAt };
    },
    clear: () => windows.clear(),
  };
}

const memory = memoryRateLimitStore();
const defaultStore = (): RateLimitStore => (process.env.NODE_ENV === "test" ? memory : dbRateLimitStore());
let store: RateLimitStore | null = null;
export const setRateLimitStore = (next: RateLimitStore | null): void => { store = next; };

const refused = new Map<string, number>();
function sweep(now: number): void {
  if (refused.size < 1000) return;
  for (const [key, resetAt] of refused) if (now >= resetAt) refused.delete(key);
}

const tooMany = (resetAt: number, now: number): RetryableHttpError => {
  const seconds = Math.max(1, Math.ceil((resetAt - now) / 1000));
  return new RetryableHttpError(429, "rate_limited", `Too many requests. Try again in ${seconds} s.`, seconds);
};

export async function enforceRateLimit(
  key: string, limit: number, windowSeconds: number, failure: LimiterFailurePolicy = DEFAULT_FAILURE_POLICY,
): Promise<number | null> {
  const now = Date.now();
  const known = refused.get(key);
  if (known !== undefined) {
    if (now < known) throw tooMany(known, now);
    refused.delete(key);
  }
  let hit: RateLimitHit;
  try {
    hit = await (store ?? defaultStore()).hit(key, limit, windowSeconds);
  } catch (cause) {
    if (failure === "fail_open") {
      console.warn("rate limiter unavailable; allowing the request (fail open)", {
        key_prefix: key.split(":")[0], error: cause instanceof Error ? cause.message : String(cause),
      });
      return null;
    }
    throw new RetryableHttpError(503, "rate_limit_unavailable",
      `Busy right now. Try again in ${UNAVAILABLE_RETRY_SECONDS} s.`, UNAVAILABLE_RETRY_SECONDS, { cause });
  }
  if (!hit.allowed) {
    refused.set(key, hit.resetAt);
    sweep(now);
    throw tooMany(hit.resetAt, now);
  }
  return hit.resetAt;
}

const instanceWindows = memoryRateLimitStore();
let instanceKeys = 0;

// In-process pre-auth flood guard for reviewed single-read GETs; never replaces the shared per-account limit.
export async function enforceInstanceRateLimit(key: string, limit: number, windowSeconds: number): Promise<void> {
  if (++instanceKeys > 10_000) { instanceWindows.clear(); instanceKeys = 0; }
  const hit = await instanceWindows.hit(key, limit, windowSeconds);
  if (!hit.allowed) throw tooMany(hit.resetAt, Date.now());
}

export function resetRateLimits(): void {
  refused.clear();
  memory.clear();
  instanceWindows.clear();
  instanceKeys = 0;
}
