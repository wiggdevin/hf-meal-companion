import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { expectJson } from "./_helpers";
const ping = vi.hoisted(() => ({
  impl: async (_s: AbortSignal): Promise<{ error: { code: string; message: string } | null }> => ({ error: null }),
  tables: [] as string[],
}));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => ({ from: (t: string) => {
  ping.tables.push(t);
  const q = { select: () => q, limit: () => q, abortSignal: (s: AbortSignal) => ping.impl(s) };
  return q;
} }) }));
const req = (ip = "203.0.113.7") => new Request("https://a.test/api/health", { headers: { "x-real-ip": ip } });
const route = () => import("@/app/api/health/route");
beforeEach(async () => {
  (await import("@/lib/server/ratelimit")).resetRateLimits();
  Object.assign(ping, { impl: async () => ({ error: null }), tables: [] });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });
it("answers 200 with commit edge-cached 10s, null version off Vercel, and 503 on error/throw", async () => {
  const { GET } = await route();
  vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "abc123");
  const ok = await GET(req());
  expect([await expectJson(ok, 200), ok.headers.get("cache-control"), ping.tables])
    .toEqual([{ ok: true, db: "ok", version: "abc123" }, "public, max-age=0, s-maxage=10", ["catalog_versions"]]);
  vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "");
  expect(await expectJson(await GET(req()), 200)).toMatchObject({ version: null });
  ping.impl = async () => ({ error: { code: "PGRST000", message: "no connection" } });
  const err = await GET(req());
  expect([await expectJson(err, 503), err.headers.get("cache-control")])
    .toEqual([expect.objectContaining({ ok: false, db: "down" }), "no-store"]);
  ping.impl = async () => { throw new Error("socket hang up"); };
  expect((await GET(req())).status).toBe(503);
});
it("gives up on a hung db at 2 s, aborts, rate limits per x-real-ip, and keeps route config", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  let aborted = false;
  ping.impl = (s) => new Promise(() => { s.addEventListener("abort", () => { aborted = true; }); });
  const mod = await route();
  const pending = mod.GET(req());
  await vi.advanceTimersByTimeAsync(1_999);
  expect(aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  const res = await pending;
  expect([res.status, aborted, res.headers.get("cache-control")]).toEqual([503, true, "no-store"]);
  ping.impl = async () => ({ error: null });
  let last = 200;
  for (let i = 0; i < 61; i += 1) last = (await mod.GET(req("198.51.100.1"))).status;
  expect([last, (await mod.GET(req("198.51.100.2"))).status, mod.runtime, mod.preferredRegion])
    .toEqual([429, 200, "nodejs", ["sfo1"]]);
  expect(mod.maxDuration).toBeLessThanOrEqual(5);
});
