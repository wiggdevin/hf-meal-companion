import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetRateLimits, setRateLimitStore } from "@/lib/server/ratelimit";

const db = vi.hoisted(() => ({ calls: [] as unknown[][], answer: (async () => ({ data: [], error: null })) as () => Promise<unknown> }));
vi.mock("@/lib/server/admin", () => ({
  adminClient: () => ({ rpc: (...args: unknown[]) => ({ abortSignal: () => { db.calls.push(args); return db.answer(); } }) }),
}));
const { partnerTerms, recordReferral } = await import("@/lib/server/business/referrals");
const { GET } = await import("@/app/api/ops/v1/partners/route");
const { GET: release } = await import("@/app/api/ops/v1/releases/current/route");

const KEY = "p".repeat(40), OTHER = "c".repeat(40), USER = "7d0f4c52-0000-4000-8000-00000000cafe", MARKER = "marker-7391";
const NOW = Date.parse("2040-03-10T12:00:00Z");
const TERMS = { partnerRef: "north-studio", agreementRef: "spring-paper", rateBps: 1000, holdDays: 30, validUntil: NOW + 1000 };
const env = (terms: unknown) => ({ MEMBERSHIP_ENABLED: "1", VERCEL_ENV: "production", PARTNER_TERMS: typeof terms === "string" ? terms : JSON.stringify(terms) });
let errors: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  resetRateLimits(); db.calls = []; db.answer = async () => ({ data: [], error: null });
  errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
  for (const [k, v] of [["MEMBERSHIP_ENABLED", "1"], ["VERCEL_ENV", "production"], ["OPS_KEY_PARTNERS", KEY], ["OPS_KEY_FUNNEL", OTHER],
    ["OPS_KEY_RELEASE", "r".repeat(40)]]) vi.stubEnv(k, v);
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); setRateLimitStore(null); errors.mockRestore(); });

describe("partnerTerms", () => {
  it("gives the partner's own terms until they end", () => {
    const all = env([TERMS, { ...TERMS, partnerRef: "other-studio" }]);
    expect(partnerTerms("north-studio", all, NOW)).toEqual(TERMS);
    expect(partnerTerms("north-studio", all, TERMS.validUntil)).toBeNull();
    for (const unknown of ["nobody", "", null, undefined, ["north-studio"], "North-Studio", `${MARKER}@x.example`]) expect(partnerTerms(unknown, all, NOW)).toBeNull();
    expect(errors).not.toHaveBeenCalled();
  });

  it("refuses a configuration with any mistake as a whole, and does not log it", () => {
    const { holdDays: _, ...noHold } = TERMS;
    const bad = [MARKER, "{}", [TERMS, TERMS], [noHold], [{ ...TERMS, rateBps: 10.5 }], [{ ...TERMS, rateBps: 10_001 }], [{ ...TERMS, holdDays: 0 }],
      [{ ...TERMS, note: MARKER }], [TERMS, { ...TERMS, partnerRef: `${MARKER} Doe` }]];
    for (const terms of bad) expect(partnerTerms("north-studio", env(terms), NOW), JSON.stringify(terms)).toBeNull();
    expect(errors).toHaveBeenCalledTimes(bad.length);
    expect(JSON.stringify(errors.mock.calls)).not.toContain(MARKER);
    expect(partnerTerms("north-studio", env(""), NOW)).toBeNull();
  });
});

describe("recordReferral", () => {
  const record = (over: { partner?: unknown; userId?: string | null } = {}, e = env([TERMS])) =>
    recordReferral({ partner: "north-studio", userId: USER, ...over }, e, NOW);

  it("sends the account and the terms of this moment", async () => {
    await record();
    expect(db.calls).toEqual([["partner_note_referral", { p_user_id: USER, p_partner_ref: "north-studio", p_agreement_ref: "spring-paper",
      p_rate_bps: 1000, p_hold_days: 30, p_valid_until: "2040-03-10T12:00:01.000Z" }]]);
  });

  it("asks nothing while membership is off, in a preview, signed out, or without terms", async () => {
    await record({}, { ...env([TERMS]), MEMBERSHIP_ENABLED: "0" });
    await record({}, { ...env([TERMS]), VERCEL_ENV: "preview" });
    await record({ userId: null }); await record({ partner: MARKER }); await record({}, env(""));
    expect(db.calls).toEqual([]);
  });

  it("never throws, and logs no account, partner or message", async () => {
    db.answer = async () => ({ data: null, error: { code: "23514", message: MARKER } });
    await record();
    db.answer = async () => { throw new Error(MARKER); };
    await record();
    const logged = JSON.stringify(errors.mock.calls);
    expect(errors).toHaveBeenCalledTimes(2);
    for (const secret of [MARKER, USER, "north-studio"]) expect(logged).not.toContain(secret);
  });
});

describe("GET /api/ops/v1/partners", () => {
  const ask = (key: string | null = KEY) =>
    GET(new Request("https://app.test/api/ops/v1/partners", { headers: key === null ? {} : { authorization: `Bearer ${key}` } }));
  type Extra = Record<string, unknown>;
  const charge = (at: string, over: Extra = {}) =>
    ({ kind: "charge", payment: 1, currency: "USD", gross_minor: 1100, tax_minor: 100, at, available_at: at, ...over });
  const OLD = "2040-01-05T00:00:00+00:00", FRESH = "2040-02-20T00:00:00+00:00";
  const people = (n: number, movements: unknown[], over: Extra = {}) => Array.from({ length: n }, () => ({
    partner_ref: "north-studio", agreement_ref: "spring-paper", rate_bps: 1000, hold_days: 30, valid_until: "2041-01-01T00:00:00+00:00",
    referred_at: "2040-01-01T00:00:00+00:00", movements, ...over }));
  const answer = (data: unknown) => { db.answer = async () => ({ data, error: null }); };
  const rows = async () => (await (await ask()).json()).rows;

  it("answers exactly the agreed fields, up to the start of the month", async () => {
    answer([...people(10, [charge(OLD)]), ...people(11, [charge(FRESH)]), ...people(4, [])]);
    const res = await ask();
    expect([res.status, res.headers.get("cache-control"), await res.json()]).toEqual([200, "no-store", {
      version: 1, mode: "live", asOf: "2040-03-01T00:00:00.000Z", currency: "USD",
      rows: [{ partnerRef: "north-studio", agreementRef: "spring-paper", referrals: 25, customers: 21, pendingMinor: 1100, clearedMinor: 1000 }],
      observedAt: "2040-03-10T12:00:00.000Z",
    }]);
    expect(db.calls).toEqual([["partner_movements", { p_mode: "live", p_before: "2040-03-01T00:00:00.000Z" }]]);
  });

  it("gives null for every number with fewer than ten accounts behind it, and leaves a small partner out", async () => {
    answer([...people(9, [charge(OLD)]), ...people(1, [charge(FRESH)]), ...people(9, [charge(OLD)], { partner_ref: "small-studio" })]);
    expect(await rows()).toEqual([{ partnerRef: "north-studio", agreementRef: "spring-paper", referrals: 10, customers: 10, pendingMinor: null, clearedMinor: null }]);
    answer([...people(9, [charge(OLD)]), ...people(1, [])]);
    expect(await rows()).toMatchObject([{ referrals: 10, customers: null, clearedMinor: null }]);
  });

  it("does not count a customer whose money went back", async () => {
    const back = charge(OLD, { kind: "refund", gross_minor: -1100, tax_minor: -100 });
    answer([...people(10, [charge(OLD)]), ...people(5, [charge(OLD), back])]);
    expect(await rows()).toMatchObject([{ referrals: 15, customers: 10, clearedMinor: 1000 }]);
  });

  it("keeps two agreements of one partner apart", async () => {
    answer([...people(10, [charge(OLD)]), ...people(10, [charge(OLD)], { agreement_ref: "autumn-paper", rate_bps: 2000 })]);
    expect((await rows()).map((r: { agreementRef: string; clearedMinor: number }) => [r.agreementRef, r.clearedMinor]))
      .toEqual([["autumn-paper", 2000], ["spring-paper", 1000]]);
  });

  it("answers 503 without details when the read fails, or holds another currency or an unknown field", async () => {
    const bad = [null, people(10, [charge(OLD, { currency: "EUR" })]), people(10, [], { email: MARKER }), people(10, [charge(OLD, { kind: "fee" })])];
    for (const data of bad) { answer(data); const res = await ask(); expect([res.status, (await res.text()).includes(MARKER)]).toEqual([503, false]); }
    db.answer = async () => ({ data: null, error: { code: "57014", message: MARKER } });
    const res = await ask();
    expect([res.status, (await res.text()).includes(MARKER)]).toEqual([503, false]);
    expect(JSON.stringify(errors.mock.calls)).not.toContain(MARKER);
  });

  it("refuses every request without its key, before any query, and its key opens no other route", async () => {
    expect([(await ask(null)).status, (await ask("x".repeat(40))).status, (await ask(OTHER)).status]).toEqual([401, 401, 403]);
    const elsewhere = await release(new Request("https://app.test/api/ops/v1/releases/current", { headers: { authorization: `Bearer ${KEY}` } }));
    expect(elsewhere.status).toBe(403);
    for (const [name, value] of [["OPS_KEY_PARTNERS", ""], ["MEMBERSHIP_ENABLED", "0"], ["VERCEL_ENV", "preview"]] as const) {
      vi.stubEnv(name, value);
      for (const key of [KEY, OTHER, "", null]) expect((await ask(key)).status, name).toBe(404);
      vi.stubEnv(name, { OPS_KEY_PARTNERS: KEY, MEMBERSHIP_ENABLED: "1", VERCEL_ENV: "production" }[name]);
    }
    expect(db.calls).toEqual([]);
  });
});
