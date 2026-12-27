import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetRateLimits, setRateLimitStore } from "@/lib/server/ratelimit";

const db = vi.hoisted(() => ({ calls: [] as unknown[][], answer: (async () => ({ data: [], error: null })) as () => Promise<unknown> }));
vi.mock("@/lib/server/admin", () => ({
  adminClient: () => ({ rpc: (...args: unknown[]) => ({ abortSignal: () => { db.calls.push(args); return db.answer(); } }) }),
}));
const { campaignRef, recordArrival } = await import("@/lib/server/business/attribution");
const { lastWeek } = await import("@/lib/server/business/funnel");
const { GET } = await import("@/app/api/ops/v1/funnel/route");

const KEY = "f".repeat(40), OTHER = "c".repeat(40);
const REF = `campaign_${"0123456789abcdef".repeat(2)}`;
const USER = "7d0f4c52-0000-4000-8000-00000000cafe";
const MARKER = "marker-7391";
let errors: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  resetRateLimits(); db.calls = []; db.answer = async () => ({ data: [], error: null });
  errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
  for (const [k, v] of [["MEMBERSHIP_ENABLED", "1"], ["VERCEL_ENV", "production"], ["OPS_KEY_FUNNEL", KEY], ["OPS_KEY_COMMERCE", OTHER]]) vi.stubEnv(k, v);
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); setRateLimitStore(null); errors.mockRestore(); });

describe("recordArrival", () => {
  const arrive = (campaign: unknown = REF, userId: string | null = null, headers: Record<string, string> = {}) =>
    recordArrival({ headers: new Headers({ "x-real-ip": "203.0.113.7", "user-agent": MARKER, referer: MARKER, ...headers }), campaign, userId });

  it("sends a visit with its campaign and nothing about the visitor", async () => {
    await arrive();
    expect(db.calls).toEqual([["campaign_count_visit", { p_campaign_ref: REF }]]);
  });

  it("treats every other value as no campaign, so no text from an address is stored", async () => {
    expect(campaignRef(undefined)).toBeNull();
    for (const bad of [null, "", MARKER, "none", `${REF}0`, REF.toUpperCase(), `${REF}\n`, ` ${REF}`, [REF], { REF }]) {
      resetRateLimits(); db.calls = [];
      expect(campaignRef(bad)).toBeNull();
      await arrive(bad);
      expect(db.calls, String(bad)).toEqual([["campaign_count_visit", { p_campaign_ref: null }]]);
    }
  });

  it("remembers the campaign of a signed-in account and counts no visit for it", async () => {
    await arrive(REF, USER);
    await arrive(MARKER, USER);
    expect(db.calls).toEqual([["campaign_note_signup", { p_user_id: USER, p_campaign_ref: REF }]]);
  });

  it("counts at most five visits an hour from one address, and no prefetch", async () => {
    for (let i = 0; i < 8; i++) await arrive();
    expect(db.calls).toHaveLength(5);
    await arrive(REF, null, { "x-real-ip": "203.0.113.8" });
    expect(db.calls).toHaveLength(6);
    const prefetches: Record<string, string>[] = [{ "next-router-prefetch": "1" }, { "sec-purpose": "prefetch;prerender" }, { purpose: "prefetch" }];
    for (const h of prefetches) {
      await arrive(REF, null, { "x-real-ip": "203.0.113.9", ...h });
    }
    expect(db.calls).toHaveLength(6);
  });

  it("does nothing at all while membership is off or in a preview", async () => {
    const hit = vi.fn(); setRateLimitStore({ hit });
    for (const [k, v] of [["MEMBERSHIP_ENABLED", ""], ["VERCEL_ENV", "preview"]]) {
      vi.stubEnv("MEMBERSHIP_ENABLED", "1"); vi.stubEnv(k, v);
      await arrive(); await arrive(REF, USER);
    }
    expect([db.calls, hit.mock.calls]).toEqual([[], []]);
  });

  it("never throws, and logs neither the account, the campaign nor the address", async () => {
    const failures = [async () => ({ error: { code: "XX000", message: `${MARKER} ${USER}` } }), async () => { throw new Error(`${MARKER} ${REF}`); }];
    for (const answer of failures) { db.answer = answer; await arrive(); await arrive(REF, USER); }
    setRateLimitStore({ hit: async () => { throw new Error(MARKER); } });
    await arrive();
    const logged = JSON.stringify(errors.mock.calls);
    expect(errors).toHaveBeenCalledTimes(5);
    for (const secret of [MARKER, USER, REF, "203.0.113"]) expect(logged).not.toContain(secret);
  });
});

describe("GET /api/ops/v1/funnel", () => {
  const get = (key?: string, query = "") => GET(new Request(`https://app.test/api/ops/v1/funnel${query}`,
    { headers: { "x-real-ip": "203.0.113.1", ...(key ? { authorization: `Bearer ${key}` } : {}) } }));
  const row = (over: object = {}) => ({ campaign_ref: REF, visits: 400, signups: 25, checkouts: 10, paid: null, ...over });
  const NOW = "2040-01-04T03:04:05.678Z"; // A Wednesday.
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: new Date(NOW) }); });

  it("returns exactly the agreed fields for the last whole week, never cached", async () => {
    db.answer = async () => ({ data: [row(), row({ campaign_ref: null, visits: 900, signups: null, checkouts: null })], error: null });
    const res = await get(KEY);
    expect([res.status, res.headers.get("cache-control"), await res.json()]).toEqual([200, "no-store", {
      version: 1, periodStart: "2039-12-26T00:00:00.000Z", periodEnd: "2040-01-02T00:00:00.000Z",
      rows: [{ campaignRef: REF, visits: 400, signups: 25, checkouts: 10, paid: null },
        { campaignRef: null, visits: 900, signups: null, checkouts: null, paid: null }],
      observedAt: NOW,
    }]);
    expect(db.calls).toEqual([["campaign_funnel", { p_week_start: "2039-12-26", p_mode: "live" }]]);
  });

  it("lets nobody choose the period", async () => {
    await get(KEY, "?periodStart=2039-12-30&week=2040-01-02&days=1");
    expect(db.calls).toEqual([["campaign_funnel", { p_week_start: "2039-12-26", p_mode: "live" }]]);
  });

  it("asks for test payments outside production", async () => {
    vi.stubEnv("VERCEL_ENV", "development");
    await get(KEY);
    expect(db.calls[0][1]).toMatchObject({ p_mode: "test" });
  });

  it("gives out nothing when the database returns a small count, another field or another reference", async () => {
    for (const bad of [row({ paid: 9 }), row({ visits: 0 }), row({ user_id: USER }), row({ campaign_ref: MARKER }), row({ signups: "12" })]) {
      resetRateLimits(); db.answer = async () => ({ data: [row(), bad], error: null });
      const res = await get(KEY), text = await res.text();
      expect([res.status, JSON.parse(text).error]).toEqual([503, "funnel_unavailable"]);
      for (const secret of [USER, MARKER, REF]) expect(text + JSON.stringify(errors.mock.calls)).not.toContain(secret);
    }
  });

  it("answers 503 without the reason when the database fails", async () => {
    db.answer = async () => ({ data: null, error: { code: "42883", message: MARKER } });
    const res = await get(KEY), text = await res.text();
    expect([res.status, res.headers.get("cache-control"), JSON.parse(text).error]).toEqual([503, "no-store", "funnel_unavailable"]);
    expect(text + JSON.stringify(errors.mock.calls)).not.toContain(MARKER);
  });

  it("refuses without a query: 401 without a key, 403 for another capability, 404 when off", async () => {
    const statuses = [(await get()).status, (await get(OTHER)).status];
    vi.stubEnv("MEMBERSHIP_ENABLED", "");
    expect([...statuses, (await get(KEY)).status, db.calls]).toEqual([401, 403, 404, []]);
  });

  it("limits a caller that holds the key", async () => {
    for (let i = 0; i < 60; i++) await get(KEY);
    expect([(await get(KEY)).status, db.calls.length]).toEqual([429, 60]);
  });
});

it("a week runs from Monday to Monday in UTC, also around its edges", () => {
  const week = (now: string) => { const { start, end } = lastWeek(new Date(now)); return [start, end].map((d) => d.toISOString().slice(0, 10)); };
  expect(week("2040-01-02T00:00:00.000Z")).toEqual(["2039-12-26", "2040-01-02"]);
  expect(week("2040-01-01T23:59:59.999Z")).toEqual(["2039-12-19", "2039-12-26"]);
  expect(week("2040-01-08T12:00:00.000Z")).toEqual(["2039-12-26", "2040-01-02"]);
});
