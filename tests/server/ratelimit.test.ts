/** Scale S2: shared limiter policy (lib/server/ratelimit.ts) with an injected store. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { jsonError } from "@/lib/server/http";
import {
  DEFAULT_FAILURE_POLICY, dbRateLimitStore, enforceRateLimit, resetRateLimits, setRateLimitStore, type RateLimitStore,
} from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";

afterEach(() => { setRateLimitStore(null); resetRateLimits(); vi.restoreAllMocks(); });
const counting = (limit: number): RateLimitStore & { hits: number } => {
  const s = { hits: 0, async hit() {
    s.hits += 1; return { allowed: s.hits <= limit, remaining: Math.max(limit - s.hits, 0), resetAt: Date.now() + 30_000 };
  } };
  return s;
};
const failing: RateLimitStore = { hit: async () => { throw new Error("db down"); } };

describe("enforceRateLimit", () => {
  it("asks the store for allowed requests and short-circuits only refused keys", async () => {
    const ok = counting(3); setRateLimitStore(ok);
    for (let i = 0; i < 3; i++) await enforceRateLimit("k", 3, 60);
    expect(ok.hits).toBe(3); resetRateLimits();
    const one = counting(1); setRateLimitStore(one);
    await enforceRateLimit("k", 1, 60);
    await expect(enforceRateLimit("k", 1, 60)).rejects.toMatchObject({ status: 429, code: "rate_limited" });
    await expect(enforceRateLimit("k", 1, 60)).rejects.toMatchObject({ status: 429 });
    expect(one.hits).toBe(2); await enforceRateLimit("other", 1, 60).catch(() => undefined); expect(one.hits).toBe(3);
  });
  it("fails closed (503 + Retry-After), emits Retry-After on 429, and warns on fail_open", async () => {
    expect(DEFAULT_FAILURE_POLICY).toBe("fail_closed"); setRateLimitStore(failing);
    const err = await enforceRateLimit("k", 5, 60).catch((e: unknown) => e);
    expect(err).toMatchObject({ status: 503, code: "rate_limit_unavailable", retryAfterSeconds: 5 });
    vi.spyOn(console, "error").mockImplementation(() => undefined); const res503 = jsonError(err);
    expect([res503.status, res503.headers.get("retry-after")]).toEqual([503, "5"]);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await expect(enforceRateLimit("reads:u1", 5, 60, "fail_open")).resolves.toBeNull();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("fail open"), expect.objectContaining({ key_prefix: "reads" }));
    setRateLimitStore(counting(0)); const res429 = jsonError(await enforceRateLimit("k", 1, 60).catch((e: unknown) => e));
    expect([res429.status, Number(res429.headers.get("retry-after")) > 0]).toEqual([429, true]);
  });
});

describe("dbRateLimitStore and requestIp", () => {
  it("calls rate_limit_hit once, parses its row, and rejects errors/malformed rows", async () => {
    const rpc = vi.fn(async () => ({ data: [{ allowed: true, remaining: 4, reset_at: "2030-01-01T00:01:00+00:00" }], error: null }));
    await expect(dbRateLimitStore(() => ({ rpc }) as never).hit("k", 5, 60))
      .resolves.toEqual({ allowed: true, remaining: 4, resetAt: Date.parse("2030-01-01T00:01:00Z") });
    expect(rpc).toHaveBeenCalledWith("rate_limit_hit", { p_key: "k", p_limit: 5, p_window_seconds: 60 });
    for (const r of [{ data: null, error: { message: "x" } }, { data: [{}], error: null }]) {
      await expect(dbRateLimitStore(() => ({ rpc: async () => r }) as never).hit("k", 5, 60)).rejects.toThrow();
    }
  });
  it("requestIp trusts only x-real-ip, never x-forwarded-for", () => {
    expect(requestIp(new Request("http://t", { headers: { "x-real-ip": "9.9.9.9", "x-forwarded-for": "1.1.1.1" } }))).toBe("9.9.9.9");
    expect(requestIp(new Request("http://t", { headers: { "x-forwarded-for": "1.1.1.1" } }))).toBe("unknown");
    expect(requestIp(new Request("http://t"))).toBe("unknown");
  });
});
