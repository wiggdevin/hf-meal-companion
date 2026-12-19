import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CLIENT_ERROR_LOG_PREFIX } from "@/lib/client-errors";
import { type DbRow, jsonReq } from "./_helpers";
let logged: unknown[][] = [];
const URL_ = "https://a.test/api/client-errors";
const post = (body: string, ip = "203.0.113.9", headers: Record<string, string> = {}) => jsonReq(URL_, body, {
  headers: { "x-real-ip": ip, cookie: "sb-access-token=secret-session", authorization: "Bearer secret-token", ...headers },
});
const route = async () => (await import("@/app/api/client-errors/route")).POST;
const lines = (): DbRow[] => logged.filter((a) => a[0] === CLIENT_ERROR_LOG_PREFIX).map((a) => JSON.parse(String(a[1])));
beforeEach(async () => {
  (await import("@/lib/server/ratelimit")).resetRateLimits(); logged = [];
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => { logged.push(args); });
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
it("logs one allowlisted line with only report fields and answers 202", async () => {
  vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "srv123");
  const res = await (await route())(post(JSON.stringify({ source: "boundary", name: "TypeError",
    message: "Cannot read 'kcal' of undefined", digest: "abc_123", route: "/foods?tab=eats#x", build: "def4567",
    at: "2026-10-08T12:00:00.000Z", userId: "11111111-1111-4111-8111-111111111111", stack: "at secret (file.ts:1:1)" })));
  const out = lines();
  expect([res.status, await res.text(), out.length, Object.keys(out[0]).sort()]).toEqual([
    202, "", 1, ["at", "build", "code", "digest", "name", "route", "serverBuild", "source"],
  ]);
  expect(out[0]).toMatchObject({ name: "TypeError", code: "unknown", route: "/foods", digest: null,
    build: "def4567", serverBuild: "srv123", source: "boundary" });
});
it("drops free text, keeps allowlisted values, and never logs request secrets", async () => {
  const POST = await route();
  await POST(post(JSON.stringify({ name: "sasha@example.com", code: "weighed 172 lb",
    message: `sasha@example.com weighed 172 lb on 2026-10-08 ${"x".repeat(500)}`,
    route: "/day/2026-10-08?user=sasha@example.com", digest: "sasha", build: "sasha example", extra: "raw-body-canary" })));
  expect(lines()[0]).toMatchObject({ name: "Other", code: "unknown", route: "other", digest: null, build: null });
  const all = JSON.stringify(logged);
  for (const leak of ["sasha", "example", "172", "2026-10-08", "weighed", "xxx",
    "secret-session", "secret-token", "203.0.113.9", "raw-body-canary"]) expect(all).not.toContain(leak);
  await POST(post(JSON.stringify({ source: "window-error", name: "ChunkLoadError", code: "chunk_load",
    route: "/design/:page", digest: "1234567@E12", build: "0123abcd" })));
  expect(lines()[1]).toMatchObject({ source: "window-error", name: "ChunkLoadError", code: "chunk_load",
    route: "/design/:page", digest: "1234567@E12", build: "0123abcd" });
});
it("answers 202 for non-object JSON and 413 for oversize declared/actual without reading", async () => {
  const POST = await route();
  for (const b of ["not json", "[1,2]", "null", "\"text\""]) expect((await POST(post(b))).status).toBe(202);
  expect((await POST(post(JSON.stringify({ code: "unknown", pad: "y".repeat(5000) })))).status).toBe(413);
  const req = post("{}", "203.0.113.11", { "content-length": "999999" });
  const text = vi.spyOn(req, "text");
  expect([(await POST(req)).status, text.mock.calls.length, req.bodyUsed]).toEqual([413, 0, false]);
  expect((await POST(post("{}", "203.0.113.9", { "content-length": "9000" }))).status).toBe(413);
  expect(lines()).toEqual([]);
});
it("cuts off an undeclared oversized stream and rate limits per IP (429 past 30)", async () => {
  const POST = await route();
  const [chunk, bodyState] = [new TextEncoder().encode("y".repeat(1024)), { pulled: 0, cancelled: false }];
  const body = new ReadableStream<Uint8Array>({
    pull(c) { if (++bodyState.pulled > 1000) c.close(); else c.enqueue(chunk); },
    cancel() { bodyState.cancelled = true; },
  }, { highWaterMark: 0 });
  const req = new Request(URL_, { method: "POST", body, headers: { "x-real-ip": "203.0.113.10" },
    duplex: "half" } as RequestInit & { duplex: "half" });
  expect([req.headers.get("content-length"), (await POST(req)).status, bodyState.cancelled, lines()]).toEqual([null, 413, true, []]);
  expect(bodyState.pulled).toBeLessThanOrEqual(6);
  const statuses = [];
  for (let i = 0; i < 31; i += 1) statuses.push((await POST(post("{}", "198.51.100.4"))).status);
  expect(statuses.slice(0, 30).every((s) => s === 202)).toBe(true);
  expect([statuses[30], (await POST(post("{}", "198.51.100.5"))).status]).toEqual([429, 202]);
});
