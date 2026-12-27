/** Who gets through the paid gate, on both routes: off, signed out, free, paid, ended, and when access cannot be read. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/server/auth";
import { requirePaidFeature } from "@/lib/server/billing/access";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { expectHttpError, jsonReq, makeFakeSupabase, type DbResult, type DbRow } from "../server/_helpers";

const ctx = vi.hoisted(() => ({ admin: (): unknown => null }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => ctx.admin() }));
vi.mock("@/lib/server/auth", async (orig) => ({ ...(await orig<typeof import("@/lib/server/auth")>()), requireUser: vi.fn() }));
const [{ requireUser }, { GET: MEMBERSHIP }, { GET: REPORT }] = await Promise.all([
  import("@/lib/server/auth"), import("@/app/api/billing/membership/route"), import("@/app/api/reports/advanced/route")]);

const [USER, OTHER] = ["6f1d0c1e-4a52-4c39-9a8e-3b2c1d0e9f11", "7f1d0c1e-4a52-4c39-9a8e-3b2c1d0e9f22"];
const MARKER = "marker-7f3a";
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
const paid = (o: DbRow = {}): DbRow => ({ user_id: USER, feature: "advanced_reports", source_ref: "s1", mode: "test",
  valid_from: inDays(-1), valid_until: inDays(30), revoked_at: null, ...o });

let billing: Record<string, DbRow[]>;
let billingReads: string[];
let ownReads: string[];
let failBilling: (() => DbResult | Promise<DbResult>) | null;

beforeEach(() => {
  resetRateLimits();
  vi.stubEnv("MEMBERSHIP_ENABLED", "1");
  vi.stubEnv("VERCEL_ENV", "development");
  billing = { billing_entitlements: [], billing_customers: [], billing_subscriptions: [], billing_checkouts: [] };
  [billingReads, ownReads, failBilling] = [[], [], null];
  const admin = makeFakeSupabase(billing, { onQuery: (q) => { billingReads.push(q.table); return failBilling?.(); } });
  ctx.admin = () => admin;
  const client = makeFakeSupabase({}, { onQuery: (q) => { ownReads.push(q.table); return undefined; } });
  vi.mocked(requireUser).mockReset().mockResolvedValue({ userId: USER, client });
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

const ask = async (route: (req: Request) => Promise<Response>) => {
  const res = await route(jsonReq("https://app.test/api/x?date=not-a-date"));
  return { status: res.status, cache: res.headers.get("cache-control"), body: await res.json() as Record<string, unknown> };
};
const routes = [["membership", MEMBERSHIP], ["report", REPORT]] as const;

describe.each(routes)("the %s route", (_, route) => {
  it.each([["off", "", "development"], ["not exactly 1", "true", "development"], ["on in a preview", "1", "preview"]])(
    "does not exist while membership is %s, and reads nothing", async (_label, value, environment) => {
      vi.stubEnv("MEMBERSHIP_ENABLED", value);
      vi.stubEnv("VERCEL_ENV", environment);
      billing.billing_entitlements.push(paid());
      expect(await ask(route)).toMatchObject({ status: 404, body: { error: "not_available" } });
      expect([vi.mocked(requireUser).mock.calls.length, billingReads, ownReads]).toEqual([0, [], []]);
    });

  it("asks somebody who is signed out to sign in", async () => {
    vi.mocked(requireUser).mockRejectedValue(new HttpError(401, "unauthorized"));
    expect((await ask(route)).status).toBe(401);
    expect([billingReads, ownReads]).toEqual([[], []]);
  });

  it.each([
    ["answers with an error", () => ({ data: null, error: { code: "42P01", message: `row of ${MARKER}` } })],
    ["throws", () => { throw new Error(`connection for ${MARKER}`); }],
  ])("refuses when the access read %s, and logs no detail of it", async (_label, fail) => {
    billing.billing_entitlements.push(paid());
    failBilling = fail;
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = await ask(route);
    expect(res).toMatchObject({ status: 503, cache: "private, no-store", body: { error: "access_unavailable" } });
    expect(ownReads).toEqual([]);
    expect(logged).toHaveBeenCalled();
    const seen = JSON.stringify([res.body, logged.mock.calls]);
    expect(seen).not.toContain(MARKER);
    expect(seen).not.toContain(USER);
  });

  it("refuses when the server has no database key", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    ctx.admin = () => { throw new Error("not configured"); };
    expect(await ask(route)).toMatchObject({ status: 503, body: { error: "access_unavailable" } });
  });
});

describe("the advanced report", () => {
  it.each<[string, DbRow[]]>([
    ["never paid", []],
    ["another account paid", [paid({ user_id: OTHER })]],
    ["paid for something else", [paid({ feature: "adaptive_coaching" })]],
    ["the paid time ended", [paid({ valid_until: inDays(-0.01) })]],
    ["the paid time has not begun", [paid({ valid_from: inDays(1) })]],
    ["access was revoked", [paid({ revoked_at: inDays(-0.01) })]],
    ["the purchase was made in the other mode", [paid({ mode: "live" })]],
  ])("is refused when %s, before any food or weight is read", async (_, rows) => {
    billing.billing_entitlements.push(...rows);
    expect(await ask(REPORT)).toMatchObject({ status: 403, cache: "private, no-store", body: { error: "membership_required" } });
    expect(ownReads).toEqual([]);
  });

  it("opens for a member, and closes at the first request after access is revoked", async () => {
    billing.billing_entitlements.push(paid());
    expect(await ask(REPORT)).toMatchObject({ status: 200, cache: "private, no-store", body: { version: 1, loggedDays: 0 } });
    const before = ownReads.length;
    expect(before).toBeGreaterThan(0);
    billing.billing_entitlements[0].revoked_at = new Date().toISOString();
    expect((await ask(REPORT)).status).toBe(403);
    expect(ownReads.length).toBe(before);
  });

  it("takes neither an account nor a feature from the address", async () => {
    billing.billing_entitlements.push(paid({ user_id: OTHER }));
    const res = await REPORT(jsonReq(`https://app.test/api/reports/advanced?userId=${OTHER}&user_id=${OTHER}&feature=none`));
    expect(res.status).toBe(403);
  });
});

describe("the membership answer", () => {
  it("is the free membership for an account that never paid", async () => {
    expect(await ask(MEMBERSHIP)).toEqual({ status: 200, cache: "private, no-store", body: {
      tier: "free", status: "free", effectiveUntil: null, cancelAtPeriodEnd: false, features: [], revision: 0 } });
  });

  it("holds the paid state and no provider reference", async () => {
    const until = inDays(30);
    billing.billing_entitlements.push(paid({ valid_until: until }));
    billing.billing_customers.push({ id: "c1", account_id: USER, customer_ref: MARKER });
    billing.billing_subscriptions.push({ id: "s1", customer_id: "c1", subscription_ref: MARKER, price_ref: MARKER, mode: "test",
      tier: "individual", state: "active", paid_through: until, cancel_at_end: true, started_at: inDays(-1),
      grace_until: null, ended_at: null, revision: 3 });
    const { body } = await ask(MEMBERSHIP);
    expect(body).toEqual({ tier: "individual", status: "active", effectiveUntil: until, cancelAtPeriodEnd: true,
      features: ["advanced_reports"], revision: 3 });
  });
});

it("the gate itself refuses while membership is off, even for a paid account", async () => {
  billing.billing_entitlements.push(paid());
  await expect(requirePaidFeature(USER, "advanced_reports")).resolves.toBeUndefined();
  vi.stubEnv("MEMBERSHIP_ENABLED", "0");
  await expectHttpError(requirePaidFeature(USER, "advanced_reports"), 404, "not_available");
});
