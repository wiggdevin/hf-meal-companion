/** T0 §5 — hot-route runtime/region/maxDuration exports, GET /api/warm contract, and pingWarm cadence. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { pingWarm, resetWarmState, ROUTES_IDLE_MS, WARM_ROUTES, WARM_URL } from "@/lib/warm-client";
import { downFetch, jsonFetch } from "./_fixtures";

const HOT_ROUTES = [
  "@/app/api/log/propose/route", "@/app/api/foods/barcode/route", "@/app/api/coach/route",
  "@/app/api/log/commit/route", "@/app/api/foods/search/route",
] as const;
vi.mock("@/lib/server/admin", () => ({ adminClient: () => ({}) }));

const warmReq = (ip = "1.2.3.4") => new Request("https://a.test/api/warm", { headers: { "x-forwarded-for": ip } });
const loadWarm = async () => { (await import("@/lib/server/ratelimit")).resetRateLimits(); return import("@/app/api/warm/route"); };
const callsOf = (fn: typeof fetch) => (fn as unknown as ReturnType<typeof vi.fn>).mock.calls;
const urlsOf = (fn: typeof fetch) => callsOf(fn).map(([u]) => String(u));

describe("the five hot routes", () => {
  it.each(HOT_ROUTES)("%s stays on nodejs, sfo1, numeric maxDuration", async (path) => {
    const mod = (await import(path)) as Record<string, unknown>;
    expect(mod.runtime).toBe("nodejs");
    expect(mod.maxDuration).toBeTypeOf("number");
    expect(mod.preferredRegion).toEqual(["sfo1"]);
  });
  it("gives coach a longer maxDuration than commit", async () => {
    const coach = (await import("@/app/api/coach/route")) as { maxDuration: number };
    const commit = (await import("@/app/api/log/commit/route")) as { maxDuration: number };
    expect(coach.maxDuration).toBeGreaterThan(commit.maxDuration);
  });
});

describe("GET /api/warm", () => {
  it("rate limits a single caller with 429", async () => {
    const { GET } = await loadWarm();
    let last = 200;
    for (let i = 0; i < 130; i += 1) last = (await GET(warmReq("9.9.9.9"))).status;
    expect(last).toBe(429);
  });
  it("answers 200, pins nodejs/sfo1, and disables caching", async () => {
    const { GET, runtime, preferredRegion } = await loadWarm();
    const res = await GET(warmReq());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(runtime).toBe("nodejs");
    expect(preferredRegion).toEqual(["sfo1"]);
  });
});

describe("pingWarm", () => {
  beforeEach(() => resetWarmState());
  it("W047: one call per foreground; hot routes again only after long idle", async () => {
    const fetchImpl = jsonFetch(200, {});
    const mock = fetchImpl as unknown as ReturnType<typeof vi.fn>;
    const t0 = 1_000_000;
    await pingWarm({ fetchImpl, now: t0 });
    expect(urlsOf(fetchImpl)).toHaveLength(1 + WARM_ROUTES.length);
    mock.mockClear();
    await pingWarm({ fetchImpl, now: t0 + 60_000 });
    await pingWarm({ fetchImpl, now: t0 + ROUTES_IDLE_MS });
    expect(urlsOf(fetchImpl)).toEqual([WARM_URL, WARM_URL]);
    mock.mockClear();
    await pingWarm({ fetchImpl, now: t0 + ROUTES_IDLE_MS + 1 });
    expect(urlsOf(fetchImpl)).toHaveLength(1 + WARM_ROUTES.length);
  });
  it("pings /api/warm (GET) and all five hot routes (keepalive, no signal, no body)", async () => {
    const fetchImpl = jsonFetch(200, {});
    await pingWarm({ fetchImpl });
    const urls = urlsOf(fetchImpl);
    expect(urls).toContain(WARM_URL);
    expect(WARM_ROUTES).toEqual(["/api/log/propose", "/api/foods/barcode", "/api/coach", "/api/log/commit", "/api/foods/search"]);
    for (const route of WARM_ROUTES) expect(urls).toContain(route);
    for (const [, init] of callsOf(fetchImpl)) {
      expect((init as RequestInit).keepalive).toBe(true);
      expect((init as RequestInit).signal ?? null).toBeNull();
      expect((init as RequestInit).body).toBeUndefined();
    }
    expect((callsOf(fetchImpl).find(([u]) => String(u) === WARM_URL)?.[1] as RequestInit).method).toBe("GET");
  });
  it("HEADs the hot routes even when they answer 405", async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 405 })) as unknown as typeof fetch;
    await pingWarm({ fetchImpl });
    for (const route of WARM_ROUTES) {
      const call = callsOf(fetchImpl).find(([u]) => String(u) === route);
      expect(call, `no ping for ${route}`).toBeDefined();
      expect((call?.[1] as RequestInit).method).toBe("HEAD");
    }
  });
  it("never throws on network failure or 401", async () => {
    await expect(pingWarm({ fetchImpl: downFetch() })).resolves.toBeUndefined();
    await expect(pingWarm({ fetchImpl: vi.fn(async () => new Response("no", { status: 401 })) as never })).resolves.toBeUndefined();
  });
});
