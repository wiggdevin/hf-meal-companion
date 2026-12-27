/** What a seat gives: the switches, every state of the payer's plan, one's own access, and a failed read. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { householdEnabled, householdPrice, priceForTier, tierForPrice } from "@/lib/billing/config";
import { requirePaidFeature } from "@/lib/server/billing/access";
import { assertMayJoin, hasSeatFeature, joinHousehold, maskedAddress, mayViewShared } from "@/lib/server/household/entitlements";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { expectHttpError, jsonReq, makeFakeSupabase, type DbResult, type DbRow } from "../server/_helpers";

const ctx = vi.hoisted(() => ({ admin: null as unknown }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => ctx.admin }));
vi.mock("@/lib/server/auth", async (orig) => ({ ...(await orig<typeof import("@/lib/server/auth")>()),
  requireUser: vi.fn(async () => { throw new Error("asked the session"); }) }));
const { GET, POST } = await import("@/app/api/billing/household/route");

const [PAYER, SEAT, OTHER] = ["6f1d0c1e-4a52-4c39-9a8e-3b2c1d0e9f11", "7f1d0c1e-4a52-4c39-9a8e-3b2c1d0e9f22", "8f1d0c1e-4a52-4c39-9a8e-3b2c1d0e9f33"];
const MARKER = "marker-7f3a";
const REPORTS = "advanced_reports";
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
const access = (user: string, source: string, o: DbRow = {}): DbRow => ({ user_id: user, feature: REPORTS, source_ref: source, mode: "test",
  valid_from: inDays(-1), valid_until: inDays(30), revoked_at: null, ...o });

let tables: Record<string, DbRow[]>;
let asked: string[];
let fail: ((table: string) => DbResult | undefined) | null;
beforeEach(() => {
  resetRateLimits();
  for (const [name, value] of Object.entries({ MEMBERSHIP_ENABLED: "1", HOUSEHOLD_PLAN_ENABLED: "1", VERCEL_ENV: "development" })) vi.stubEnv(name, value);
  tables = {
    households: [{ id: "h1", organizer_id: PAYER }],
    household_members: [PAYER, SEAT].map((user_id) => ({ household_id: "h1", user_id, joined_at: inDays(-1) })),
    household_grants: [{ household_id: "h1", owner_id: PAYER, viewer_id: SEAT, resource: "meal_plan" }],
    billing_customers: [{ id: "c1", account_id: PAYER }], billing_checkouts: [],
    billing_subscriptions: [{ id: "s1", customer_id: "c1", mode: "test", tier: "household", state: "active", paid_through: inDays(29),
      cancel_at_end: false, started_at: inDays(-1), grace_until: null, ended_at: null, revision: 1 }],
    billing_entitlements: [access(PAYER, "s1"), access(PAYER, "s1", { feature: "shared_planning" })],
  };
  [asked, fail] = [[], null];
  ctx.admin = makeFakeSupabase(tables, { onQuery: (q) => { asked.push(q.table); return fail?.(q.table); } });
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
const admin = () => ctx.admin as Parameters<typeof hasSeatFeature>[0];
const seat = (user = SEAT) => hasSeatFeature(admin(), user, REPORTS);
const shared = () => mayViewShared(admin(), SEAT, PAYER, "meal_plan");

describe("the household switch", () => {
  const ENV = { MEMBERSHIP_ENABLED: "1", HOUSEHOLD_PLAN_ENABLED: "1", STRIPE_PRICE_INDIVIDUAL: "price_one", STRIPE_PRICE_HOUSEHOLD: "price_home" };
  it("is on only for exactly 1, with membership on, and never in a preview", () => {
    expect([householdEnabled(ENV), householdPrice(ENV)]).toEqual([true, "price_home"]);
    for (const off of [{ HOUSEHOLD_PLAN_ENABLED: undefined }, { HOUSEHOLD_PLAN_ENABLED: "" }, { HOUSEHOLD_PLAN_ENABLED: "true" },
      { MEMBERSHIP_ENABLED: "" }, { VERCEL_ENV: "preview" }]) {
      expect([householdEnabled({ ...ENV, ...off }), householdPrice({ ...ENV, ...off })]).toEqual([false, null]);
    }
  });
  it.each([undefined, "", "prod_home", "price_", "12.34", "price_one"])("sells nothing with the price %j", (price) => {
    expect(householdPrice({ ...ENV, STRIPE_PRICE_HOUSEHOLD: price })).toBeNull();
  });
  it("its price is recognised only while it is on, and the general checkout never sells it", () => {
    expect([tierForPrice("price_home", ENV), tierForPrice("price_one", ENV), priceForTier("household", ENV)]).toEqual(["household", "individual", null]);
    expect(tierForPrice("price_home", { ...ENV, HOUSEHOLD_PLAN_ENABLED: "" })).toBeNull();
    expect(tierForPrice("price_one", { ...ENV, STRIPE_PRICE_HOUSEHOLD: "price_one" })).toBeNull();
  });

  it.each([["HOUSEHOLD_PLAN_ENABLED", ""], ["MEMBERSHIP_ENABLED", ""], ["VERCEL_ENV", "preview"]])(
    "with %s %j the route is not found, a seat gives nothing, and nothing is read", async (name, value) => {
      vi.stubEnv(name, value);
      for (const res of [await GET(jsonReq("https://app.test/x")), await POST(jsonReq("https://app.test/x", { action: "leave" }))]) {
        expect([res.status, await res.json()]).toMatchObject([404, { error: "not_available" }]);
      }
      expect([await seat(), await shared(), asked]).toEqual([false, false, []]);
    });

  it("off: the paid gate asks what it asked before, and nothing about a household", async () => {
    vi.stubEnv("HOUSEHOLD_PLAN_ENABLED", "");
    await expect(requirePaidFeature(PAYER, REPORTS)).resolves.toBeUndefined();
    await expectHttpError(requirePaidFeature(SEAT, REPORTS), 403, "membership_required");
    expect(asked).toEqual(["billing_entitlements", "billing_entitlements"]);
  });
});

describe("a seat", () => {
  it("opens the paid features of the plan, for members only", async () => {
    expect([await seat(), await seat(OTHER), await shared()]).toEqual([true, false, true]);
    await expect(requirePaidFeature(SEAT, REPORTS)).resolves.toBeUndefined();
    await expectHttpError(requirePaidFeature(OTHER, REPORTS), 403, "membership_required");
  });

  it("does not pass on what the payer has from elsewhere", async () => {
    tables.billing_entitlements.push(access(PAYER, "gift", { feature: "adaptive_coaching", source_kind: "grant" }));
    expect(await hasSeatFeature(admin(), SEAT, "adaptive_coaching")).toBe(false);
  });

  it.each<[string, () => void]>([
    ["the payment was refunded or is disputed", () => {
      tables.billing_subscriptions[0].state = "suspended";
      for (const row of tables.billing_entitlements) row.revoked_at = inDays(-0.01);
    }],
    ["the plan ended", () => {
      Object.assign(tables.billing_subscriptions[0], { state: "expired", ended_at: inDays(-0.01) });
      for (const row of tables.billing_entitlements) row.revoked_at = inDays(-0.01);
    }],
    ["the paid time ran out and no event came", () => { for (const row of tables.billing_entitlements) row.valid_until = inDays(-0.01); }],
    ["the purchase was made in the other mode", () => {
      for (const row of [...tables.billing_entitlements, ...tables.billing_subscriptions]) row.mode = "live";
    }],
    ["the payer changed to a plan for one person", () => { tables.billing_subscriptions[0].tier = "individual"; }],
    ["the payer only has a gift", () => { tables.billing_subscriptions.length = 0; }],
    ["the household was closed", () => { tables.households.length = 0; tables.household_members.length = 0; tables.household_grants.length = 0; }],
    ["the seat was taken away", () => { tables.household_members.pop(); tables.household_grants.length = 0; }],
  ])("gives nothing from the next request when %s", async (_, end) => {
    expect([await seat(), await shared()]).toEqual([true, true]);
    end();
    expect([await seat(), await shared()]).toEqual([false, false]);
    await expectHttpError(requirePaidFeature(SEAT, REPORTS), 403, "membership_required");
    // An own membership does not depend on any of it, and is not even compared with the household.
    tables.billing_entitlements.push(access(SEAT, "own"));
    asked.length = 0;
    await expect(requirePaidFeature(SEAT, REPORTS)).resolves.toBeUndefined();
    expect(asked).toEqual(["billing_entitlements"]);
  });

  it("goes on while a failed payment is tried again", async () => {
    Object.assign(tables.billing_subscriptions[0], { state: "grace", grace_until: inDays(5) });
    expect(await seat()).toBe(true);
  });

  it.each(["household_members", "households", "billing_customers", "billing_subscriptions"])(
    "gives nothing when %s cannot be read, and never takes away one's own access", async (table) => {
      fail = (t) => (t === table ? { data: null, error: { code: "57014", message: `row of ${MARKER}` } } : undefined);
      const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
      const refused = await requirePaidFeature(SEAT, REPORTS).catch((e: unknown) => e);
      expect(refused).toMatchObject({ status: 503, code: "access_unavailable", cause: { code: "57014" } });
      expect(JSON.stringify([refused, (refused as Error).message, logged.mock.calls])).not.toContain(MARKER);
      await expect(shared()).rejects.toMatchObject({ status: 500 });
      tables.billing_entitlements.push(access(SEAT, "own"));
      await expect(requirePaidFeature(SEAT, REPORTS)).resolves.toBeUndefined();
    });
});

describe("taking a seat", () => {
  const join = (user: string, closeCheckout = async (): Promise<"expired" | "completed"> => "expired") =>
    assertMayJoin(admin(), user, () => ({ closeCheckout }) as never);
  const checkout = (o: DbRow = {}): DbRow => ({ id: "k1", user_id: SEAT, tier: "household", state: "open", session_ref: "cs_1", created_at: inDays(-2), expires_at: inDays(-1), ...o });

  it("is refused while an own household plan or its payment is not over", async () => {
    await expect(join(SEAT)).resolves.toBeUndefined();
    for (const state of ["pending", "active", "grace", "suspended"]) {
      tables.billing_subscriptions[0].state = state;
      await expectHttpError(join(PAYER), 409, "own_household_plan");
    }
    tables.billing_subscriptions[0].state = "expired";
    await expect(join(PAYER)).resolves.toBeUndefined();
    tables.billing_checkouts = [checkout()];
    await expect(join(SEAT)).resolves.toBeUndefined();
    expect(tables.billing_checkouts[0].state).toBe("expired");
    tables.billing_checkouts = [checkout()];
    await expectHttpError(join(SEAT, async () => "completed"), 409, "own_household_plan");
    await expectHttpError(join(SEAT, async () => { throw new Error("down"); }), 502, "provider_unavailable");
    tables.billing_checkouts = [checkout({ expires_at: inDays(1) })];
    await expectHttpError(join(SEAT), 409, "own_household_plan");
  });

  it("that is refused takes back only that seat, and says why also when that fails", async () => {
    const started = checkout({ expires_at: inDays(1) });
    const member = (household_id: string) => ({ household_id, user_id: OTHER, joined_at: inDays(0) });
    /** `meanwhile` runs while the check after joining reads. */
    const taking = async (meanwhile: () => void, broken = false) => {
      tables.billing_checkouts = [];
      let joined = false;
      const db = makeFakeSupabase(tables, {
        auth: { admin: { getUserById: async () => ({ data: { user: { email: "o@example.test", email_confirmed_at: inDays(-9) } }, error: null }) } },
        rpc: (name: string) => {
          expect(name).toBe("household_accept");
          tables.household_members.push(member("h1"));
          joined = true;
          return { data: "joined", error: null };
        },
        onQuery: (q: { op: string; table: string }) => {
          if (broken && q.op === "delete") return { data: null, error: { code: "57014" } };
          if (joined && q.table === "billing_checkouts") { joined = false; tables.billing_checkouts = [{ ...started, user_id: OTHER }]; meanwhile(); }
          return undefined;
        },
      } as unknown as Parameters<typeof makeFakeSupabase>[1]);
      await expectHttpError(joinHousehold(db, OTHER, "code", () => ({}) as never), 409, "own_household_plan");
      return tables.household_members.filter((m) => m.user_id === OTHER).map((m) => m.household_id);
    };
    expect(await taking(() => undefined)).toEqual([]);
    const moved = () => { tables.household_members = [...tables.household_members.filter((m) => m.user_id !== OTHER), member("own")]; };
    expect(await taking(moved)).toEqual(["own"]);
    tables.household_members = tables.household_members.filter((m) => m.user_id !== OTHER);
    const warned = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(await taking(() => undefined, true)).toEqual(["h1"]);
    expect(warned).toHaveBeenCalledOnce();
  });

  // The client gives an empty 404 as no data and no error.
  it.each(["billing_checkouts", "billing_customers", "billing_subscriptions"])("is not given on an empty answer about %s", async (table) => {
    for (const data of [null, []]) {
      fail = (t) => (t === table ? { data, error: null, count: null } : undefined);
      await expect(join(PAYER)).rejects.toMatchObject({ status: 500, code: "internal" });
    }
  });
});

it.each([["anna@example.test", "a…a@example.test"], ["al@example.test", "a…l@example.test"], ["b@example.test", "b…@example.test"]])(
  "shows of %s only %s", (address, shown) => { expect(maskedAddress(address)).toBe(shown); });
