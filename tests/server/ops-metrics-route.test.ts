import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { expectJson } from "./_helpers";
const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => ({ rpc }) }));
vi.mock("server-only", () => ({}));
const { GET } = await import("@/app/api/ops/metrics/route");
const TOKEN = "t".repeat(40);
const SNAPSHOT = { days: 30, signups_by_day: [] };
const get = (headers: Record<string, string> = {}, query = "") =>
  GET(new Request(`https://app.test/api/ops/metrics${query}`, { headers: { "x-real-ip": "203.0.113.1", ...headers } }));
const bearer = (t = TOKEN) => ({ authorization: `Bearer ${t}` });
beforeEach(() => {
  resetRateLimits(); rpc.mockReset().mockResolvedValue({ data: SNAPSHOT, error: null }); vi.stubEnv("OPS_METRICS_TOKEN", TOKEN);
});
afterEach(() => { vi.unstubAllEnvs(); });
it("answers 404 for unset/short token and 401 for bad bearer without calling db", async () => {
  for (const v of ["", "short-token", "x".repeat(31)]) {
    vi.stubEnv("OPS_METRICS_TOKEN", v); const res = await get(bearer(v || "x"));
    expect([res.status, res.headers.get("cache-control")]).toEqual([404, "no-store"]);
  }
  vi.stubEnv("OPS_METRICS_TOKEN", TOKEN);
  for (const h of [{}, { authorization: "Basic abc" }, bearer("w".repeat(40)), bearer("t".repeat(39)), bearer(`${TOKEN}x`)]) {
    expect((await get(h)).status).toBe(401);
  }
  expect(rpc).not.toHaveBeenCalled();
});
it("answers 200 no-store, clamps ?days= to 1..90, and hides db error details", async () => {
  const res = await get(bearer());
  expect([await expectJson(res, 200), res.headers.get("cache-control")]).toEqual([SNAPSHOT, "no-store"]);
  for (const [q, days] of [["", 30], ["?days=7", 7], ["?days=0", 1], ["?days=500", 90],
    ["?days=abc", 30], ["?days=2.5", 30], ["?days=", 30], ["?days=%20", 30]] as const) {
    rpc.mockClear(); await get(bearer(), q);
    expect(rpc).toHaveBeenCalledWith("ops_metrics_snapshot", { p_days: days });
  }
  rpc.mockResolvedValue({ data: null, error: { code: "42501", message: "secret detail" } });
  expect(JSON.stringify(await expectJson(await get(bearer()), 503))).not.toContain("secret detail");
});
it("enforces separate valid (60/min) and bad-token (10/min) buckets keyed on x-real-ip", async () => {
  let last = 200;
  for (let i = 0; i < 61; i++) last = (await get(bearer())).status;
  expect([last, (await get({ ...bearer(), "x-real-ip": "203.0.113.77" })).status]).toEqual([429, 200]);
  const bad = (ip: string, extra: Record<string, string> = {}) => get({ ...bearer("w".repeat(40)), "x-real-ip": ip, ...extra });
  const statuses = await Promise.all(Array.from({ length: 11 }, async () => (await bad("198.51.100.1")).status));
  expect(statuses).toEqual([...Array(10).fill(401), 429]);
  expect([(await bad("198.51.100.2")).status, (await bad("198.51.100.1", { "x-forwarded-for": "198.51.100.99" })).status,
    (await bad("198.51.100.3", { "x-forwarded-for": "198.51.100.1" })).status,
    (await get({ ...bearer(), "x-real-ip": "198.51.100.1" })).status]).toEqual([401, 429, 401, 200]);
  for (let i = 0; i < 5; i++) await get({ authorization: "Bearer nope", "x-real-ip": "192.0.2.5" });
  expect((await get({ ...bearer(), "x-real-ip": "192.0.2.5" })).status).toBe(200);
});
