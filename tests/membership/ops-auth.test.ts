import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OpsCapability } from "@/lib/server/ops-auth";
import { resetRateLimits, setRateLimitStore } from "@/lib/server/ratelimit";

const db = vi.hoisted(() => ({ calls: [] as unknown[][], answer: (async () => ({ error: null })) as (s: AbortSignal) => Promise<unknown> }));
vi.mock("@/lib/server/admin", () => ({
  adminClient: () => ({
    from: (table: string) => ({
      select: (...args: unknown[]) => ({
        limit: (n: number) => ({ abortSignal: (s: AbortSignal) => { db.calls.push([table, ...args, n]); return db.answer(s); } }),
      }),
    }),
  }),
}));
const { requireOpsKey } = await import("@/lib/server/ops-auth");
const { GET } = await import("@/app/api/ops/v1/releases/current/route");

const VARIABLES: Record<OpsCapability, string> = {
  "commerce.read": "OPS_KEY_COMMERCE", "funnel.read": "OPS_KEY_FUNNEL", "cases.read": "OPS_KEY_CASES",
  "cases.reply": "OPS_KEY_CASE_REPLY", "release.read": "OPS_KEY_RELEASE",
  "partners.read": "OPS_KEY_PARTNERS",
};
const CAPABILITIES = Object.keys(VARIABLES) as OpsCapability[];
const keyOf = (c: OpsCapability) => `${c}-`.padEnd(40, "k");
const ON: Record<string, string | undefined> = {
  MEMBERSHIP_ENABLED: "1", VERCEL_ENV: "production",
  ...Object.fromEntries(CAPABILITIES.map((c) => [VARIABLES[c], keyOf(c)])),
};
const SHA = "0123456789abcdef0123456789abcdef01234567";
const hits = vi.fn();
const request = (authorization?: string, ip = "203.0.113.1") =>
  new Request("https://app.test/api/ops/v1/releases/current", { headers: { "x-real-ip": ip, ...(authorization ? { authorization } : {}) } });
const refusal = async (c: OpsCapability, authorization?: string, env = ON, ip?: string) =>
  requireOpsKey(request(authorization, ip), c, env).then(() => "allowed", (e: { status?: number }) => e.status);
let errors: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  resetRateLimits(); db.calls = []; db.answer = async () => ({ error: null }); hits.mockReset();
  errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); setRateLimitStore(null); errors.mockRestore(); });

describe("operations API keys", () => {
  it("lets each key open its own capability and answers 403 for every other one", async () => {
    for (const mine of CAPABILITIES) {
      for (const theirs of CAPABILITIES) {
        resetRateLimits();
        expect(await refusal(mine, `Bearer ${keyOf(theirs)}`), `${theirs} on ${mine}`).toBe(mine === theirs ? "allowed" : 403);
      }
    }
  });

  it("answers 401 for a missing, wrong, partial or misplaced key", async () => {
    const key = keyOf("release.read");
    for (const given of [undefined, "", "Bearer", "Bearer ", key, `Basic ${key}`, `Bearer ${key.slice(1)}`, `Bearer ${key}x`,
      `Bearer ${key.toUpperCase()}`]) {
      resetRateLimits();
      expect(await refusal("release.read", given), String(given)).toBe(401);
    }
  });

  it("answers 404 before any query when membership is off, in a preview, or without a usable key", async () => {
    setRateLimitStore({ hit: hits });
    const key = `Bearer ${keyOf("release.read")}`;
    const off: Record<string, string | undefined>[] = [
      { MEMBERSHIP_ENABLED: undefined }, { MEMBERSHIP_ENABLED: "0" }, { VERCEL_ENV: "preview" }, { OPS_KEY_RELEASE: undefined },
      { OPS_KEY_RELEASE: "" }, { OPS_KEY_RELEASE: "k".repeat(31) }, { OPS_KEY_RELEASE: `${"k".repeat(20)} ${"k".repeat(20)}` },
    ];
    for (const change of off) {
      const env = { ...ON, ...change };
      for (const given of [key, `Bearer ${env.OPS_KEY_RELEASE}`, undefined]) {
        expect(await refusal("release.read", given, env), JSON.stringify(change)).toBe(404);
      }
    }
    expect(hits).not.toHaveBeenCalled();
  });

  it("refuses a key that is used in two places, on both sides, and never logs it", async () => {
    const key = keyOf("commerce.read");
    const env = { ...ON, OPS_KEY_RELEASE: ` ${key}\n` };
    expect([await refusal("release.read", `Bearer ${key}`, env), await refusal("commerce.read", `Bearer ${key}`, env)]).toEqual([404, 404]);
    for (const secret of ["CRON_SECRET", "OPS_METRICS_TOKEN"]) {
      expect(await refusal("commerce.read", `Bearer ${key}`, { ...ON, [secret]: key })).toBe(404);
    }
    expect(JSON.stringify(errors.mock.calls)).toContain("OPS_KEY_RELEASE");
    expect(JSON.stringify(errors.mock.calls)).not.toContain(key);
  });

  it("limits refusals per address without locking out the right key", async () => {
    const wrong = (ip?: string) => refusal("release.read", "Bearer nope", ON, ip);
    for (let i = 0; i < 10; i++) expect(await wrong()).toBe(401);
    expect([await wrong(), await refusal("release.read", `Bearer ${keyOf("release.read")}`)]).toEqual([429, "allowed"]);
    expect([await wrong("203.0.113.2"), await wrong()]).toEqual([401, 429]);
  });
});

describe("GET /api/ops/v1/releases/current", () => {
  const RIGHT = `Bearer ${keyOf("release.read")}`;
  beforeEach(() => {
    for (const [k, v] of Object.entries({ ...ON, VERCEL_GIT_COMMIT_SHA: SHA })) vi.stubEnv(k, v);
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2040-01-02T03:04:05.678Z") });
  });
  const answer = { version: 1, commitSha: SHA, environment: "production", ready: true, observedAt: "2040-01-02T03:04:05.678Z" };

  it("returns exactly the agreed fields and is never cached", async () => {
    const res = await GET(request(RIGHT));
    expect([res.status, res.headers.get("cache-control"), await res.json()]).toEqual([200, "no-store", answer]);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(db.calls).toEqual([["billing_events", "event_ref", { head: true }, 1]]);
  });

  it("says ready: false, and nothing else, when the tables are missing, the database throws or it is too slow", async () => {
    const slow = (signal: AbortSignal) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
    for (const broken of [async () => ({ error: { code: "42P01", message: "secret detail" } }),
      async () => { throw new Error("secret detail"); }, slow]) {
      db.answer = broken;
      const res = await GET(request(RIGHT));
      expect([res.status, await res.json()]).toEqual([200, { ...answer, ready: false }]);
    }
    expect(JSON.stringify(errors.mock.calls)).not.toContain("secret detail");
  });

  it("answers 503 when the build has no commit or no deployed environment", async () => {
    for (const [k, v] of [["VERCEL_GIT_COMMIT_SHA", ""], ["VERCEL_GIT_COMMIT_SHA", "abc123"], ["VERCEL_ENV", "development"]]) {
      vi.stubEnv("VERCEL_GIT_COMMIT_SHA", SHA); vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv(k, v);
      const res = await GET(request(RIGHT));
      expect([res.status, (await res.json()).error]).toEqual([503, "release_unknown"]);
    }
  });

  it("refuses without a query: 404 when off, 401 without a key, 403 for another capability", async () => {
    const statuses = [(await GET(request())).status, (await GET(request(`Bearer ${keyOf("commerce.read")}`))).status];
    vi.stubEnv("MEMBERSHIP_ENABLED", "");
    const off = await GET(request(RIGHT));
    expect([...statuses, off.status, off.headers.get("cache-control")]).toEqual([401, 403, 404, "no-store"]);
    expect(db.calls).toEqual([]);
  });
});
