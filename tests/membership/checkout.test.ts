/** Starting a membership checkout: one open checkout per account, server-chosen price, no lost session. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";
import { startCheckout } from "@/lib/server/billing/checkout";
import { BillingProviderError, KEY_IN_USE } from "@/lib/server/billing/stripe";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { fakeBillingDb, fakeCheckoutProvider, type BillingTables } from "../helpers/checkout-fakes";
import { expectHttpError, jsonReq, type DbResult, type QueryState } from "../server/_helpers";

const ctx = vi.hoisted(() => ({ admin: null as unknown, provider: null as unknown, touched: [] as string[] }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => { ctx.touched.push("admin"); return ctx.admin; } }));
vi.mock("@/lib/server/auth", async (orig) => ({ ...(await orig<typeof import("@/lib/server/auth")>()), requireUser: vi.fn() }));
vi.mock("@/lib/server/billing/stripe", async (orig) => ({
  ...(await orig<typeof import("@/lib/server/billing/stripe")>()),
  stripeProvider: () => { if (!ctx.provider) throw new Error("no key"); return ctx.provider; },
}));
const [{ requireUser }, { POST }] = await Promise.all([import("@/lib/server/auth"), import("@/app/api/billing/checkout/route")]);

const [USER, OTHER] = ["6f1d0c1e-4a52-4c39-9a8e-3b2c1d0e9f11", "7f1d0c1e-4a52-4c39-9a8e-3b2c1d0e9f22"];
const NOW = Date.parse("2040-01-01T00:00:00Z");
const MINUTE = 60_000;
const key = () => crypto.randomUUID();
const wait = () => new Promise<void>((done) => setTimeout(done, 3));
const offline = async () => { throw new BillingProviderError("stripe_timeout"); };

let tables: BillingTables;
let fake: ReturnType<typeof fakeCheckoutProvider>;
let clock: number;
let before: (q: QueryState) => DbResult | undefined | void;
let db: SupabaseClient;

beforeEach(() => {
  resetRateLimits();
  tables = { billing_checkouts: [], billing_customers: [], billing_subscriptions: [] };
  fake = fakeCheckoutProvider();
  clock = NOW;
  before = () => undefined;
  db = fakeBillingDb(tables, (q) => before(q));
  Object.assign(ctx, { admin: db, provider: fake.provider, touched: [] });
  vi.mocked(requireUser).mockReset().mockResolvedValue({ userId: USER, client: {} as SupabaseClient });
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

const start = (requestKey = key(), o: { userId?: string; priceRef?: string } = {}) =>
  startCheckout({ admin: db, provider: fake.provider, now: () => new Date(clock), env: {}, wait },
    { userId: USER, tier: "individual", priceRef: "price_a", requestKey, ...o });
const states = () => tables.billing_checkouts.map((r) => r.state);
function subscribed(state: string, mode = "test") {
  tables.billing_customers.push({ id: "c1", account_id: USER, customer_ref: "cus_1", mode });
  tables.billing_subscriptions.push({ id: "s1", customer_id: "c1", state });
}

describe("one open checkout per account", () => {
  it("opens one with the server's price and stores its session before giving out the address", async () => {
    const { url } = await start();
    const [row] = tables.billing_checkouts;
    expect(row).toMatchObject({ user_id: USER, tier: "individual", price_ref: "price_a", state: "open", session_ref: fake.sessions[0].ref });
    expect(url).toBe(fake.sessions[0].url);
    expect(fake.sessions[0].input).toEqual({ checkoutRef: row.id, priceRef: "price_a", idempotencyKey: `checkout-${row.id}` });
  });

  it.each([[2, "the same key", true], [3, "the same key", true], [2, "different keys", false], [3, "different keys", false]])(
    "gives %i clicks at the same time one session, with %s", async (clicks, _, same) => {
      const checkout = vi.spyOn(fake.provider, "checkout");
      const first = key();
      const urls = await Promise.all(Array.from({ length: clicks }, () => start(same ? first : key())));
      expect(new Set(urls.map((u) => u.url)).size).toBe(1);
      expect([fake.openSessions().length, fake.closed, states()]).toEqual([1, [], ["open"]]);
      // Proves that the provider did refuse the key while the first call was running.
      const refused = checkout.mock.settledResults.filter((r) => r.type === "rejected");
      expect(refused.length).toBeGreaterThan(0);
    });

  it("leaves the row to the request that is still working when the wait runs out", async () => {
    vi.spyOn(fake.provider, "checkout").mockRejectedValue(new BillingProviderError(KEY_IN_USE));
    await expectHttpError(start(), 502, "provider_unavailable");
    expect(states()).toEqual(["open"]);
    vi.mocked(fake.provider.checkout).mockRestore();
    expect((await start()).url).toBe(fake.sessions[0].url);
    expect(states()).toEqual(["open"]);
  });

  it("gives a later click the same open session, and two accounts one each", async () => {
    const first = await start();
    expect(await start()).toEqual(first);
    expect(await start(key(), { userId: OTHER })).not.toEqual(first);
    expect(fake.sessions).toHaveLength(2);
  });

  it("closes the old session at the provider when the price changed", async () => {
    await start();
    const { url } = await start(key(), { priceRef: "price_b" });
    expect(fake.closed).toEqual([fake.sessions[0].ref]);
    expect([fake.openSessions().map((s) => s.url), states()]).toEqual([[url], ["failed", "open"]]);
  });

  it("keeps the old checkout when it cannot be closed", async () => {
    await start();
    vi.spyOn(fake.provider, "closeCheckout").mockImplementation(offline);
    await expectHttpError(start(key(), { priceRef: "price_b" }), 502, "provider_unavailable");
    expect([fake.sessions.length, states()]).toEqual([1, ["open"]]);
  });
});

describe("a request that is out of date or not this account's", () => {
  it("refuses the key of an expired checkout and starts a new one for a new key", async () => {
    const old = key();
    await start(old);
    fake.sessions[0].state = "expired";
    await expectHttpError(start(old), 400, "invalid_request");
    expect(states()).toEqual(["expired"]);
    expect((await start()).url).toBe(fake.sessions[1].url);
  });

  it("refuses the key of a finished purchase, as a member while the subscription runs", async () => {
    const used = key();
    await start(used);
    tables.billing_checkouts[0].state = "completed";
    subscribed("active");
    await expectHttpError(start(used), 409, "already_member");
    tables.billing_subscriptions[0].state = "expired";
    await expectHttpError(start(used), 400, "invalid_request");
  });

  it("refuses a key another account used, and touches nothing of that account", async () => {
    const theirs = key();
    await start(theirs, { userId: OTHER });
    const kept = structuredClone(tables.billing_checkouts);
    await expectHttpError(start(theirs), 400, "invalid_request");
    expect([tables.billing_checkouts, fake.sessions.length]).toEqual([kept, 1]);
  });

  it("asks an account that was just deleted to sign in", async () => {
    before = (q) => (q.op === "insert" ? { data: null, error: { code: "23503", message: "foreign key" } } : undefined);
    await expectHttpError(start(), 401, "sign_in");
    expect(fake.sessions).toEqual([]);
  });
});

describe("an account with a membership", () => {
  it.each(["pending", "active", "grace", "suspended"])("cannot buy a second one while it is %s", async (state) => {
    subscribed(state);
    await expectHttpError(start(), 409, "already_member");
    expect([fake.sessions.length, states().includes("open")]).toEqual([0, false]);
  });

  it("can buy again after it ended, as the same customer", async () => {
    subscribed("expired");
    await start();
    expect(fake.sessions[0].input.customerRef).toBe("cus_1");
  });

  it("cannot buy again between paying and the payment event", async () => {
    await start();
    fake.sessions[0].state = "completed";
    await expectHttpError(start(), 409, "already_member");
    await expectHttpError(start(key(), { priceRef: "price_b" }), 409, "already_member");
    expect([fake.sessions.length, states()]).toEqual([1, ["open"]]);
  });

  it("is seen when the payment event lands just before the new row", async () => {
    before = (q) => { if (q.op === "insert") subscribed("active"); };
    await expectHttpError(start(), 409, "already_member");
    expect([fake.sessions.length, states()]).toEqual([0, ["failed"]]);
  });

  it("closes a session that is still open beside it", async () => {
    await start();
    subscribed("active");
    await expectHttpError(start(), 409, "already_member");
    expect([fake.openSessions(), states()]).toEqual([[], ["failed"]]);
  });

  it("never uses a customer of the other provider mode", async () => {
    subscribed("expired", "live");
    await expectHttpError(start(), 502, "provider_unavailable");
    expect([fake.sessions.length, states()]).toEqual([0, ["failed"]]);
  });
});

describe("failures", () => {
  it("lets the same request try again after the provider failed", async () => {
    const again = key();
    const checkout = vi.spyOn(fake.provider, "checkout").mockImplementationOnce(offline);
    await expectHttpError(start(again), 502, "provider_unavailable");
    expect(states()).toEqual(["failed"]);
    const { url } = await start(again);
    expect([url, states()]).toEqual([fake.sessions[0].url, ["open"]]);
    const keys = checkout.mock.calls.map(([input]) => input.idempotencyKey);
    expect(new Set(keys).size).toBe(2);
  });

  const failWrites = (q: QueryState): DbResult | undefined =>
    (q.op === "update" && "session_ref" in (q.payload as object) ? { data: null, error: { code: "57014" } } : undefined);

  it("closes a session it cannot store, and gives out no address", async () => {
    before = failWrites;
    await expectHttpError(start(), 502, "provider_unavailable");
    expect([fake.closed, fake.openSessions(), states()]).toEqual([[fake.sessions[0].ref], [], ["failed"]]);
  });

  it("closes a session whose row went with a deleted account", async () => {
    before = (q) => { if (q.op === "update") tables.billing_checkouts = []; };
    await expectHttpError(start(), 502, "provider_unavailable");
    expect(fake.openSessions()).toEqual([]);
  });

  it("keeps a session that was stored although the answer got lost", async () => {
    before = (q) => {
      const failed = failWrites(q);
      if (failed) Object.assign(tables.billing_checkouts[0], q.payload);
      return failed;
    };
    expect(await start()).toEqual({ url: fake.sessions[0].url });
    expect(fake.closed).toEqual([]);
  });

  it("takes up a checkout that stopped before its session was stored, but not an old one", async () => {
    const left = (minutes: number) => ({ id: crypto.randomUUID(), user_id: USER, tier: "individual", price_ref: "price_a",
      request_key: key(), session_ref: null, state: "open", created_at: new Date(NOW - minutes * MINUTE).toISOString() });
    tables.billing_checkouts = [left(10)];
    await start();
    expect([fake.sessions[0].input.checkoutRef, states()]).toEqual([tables.billing_checkouts[0].id, ["open"]]);
    tables.billing_checkouts = [left(60)];
    await start();
    expect([fake.sessions[1].input.checkoutRef, states()]).toEqual([tables.billing_checkouts[1].id, ["failed", "open"]]);
  });

  it("does not give out a session that was closed before it was stored", async () => {
    const { provider } = fake;
    const row = { id: "r1", user_id: USER, tier: "individual", price_ref: "price_a", request_key: key(), session_ref: null,
      state: "open", created_at: new Date(NOW).toISOString() };
    tables.billing_checkouts = [row];
    const old = await provider.checkout({ checkoutRef: "r1", priceRef: "price_a", idempotencyKey: "checkout-r1" });
    await provider.closeCheckout(old.sessionRef);
    expect((await start()).url).toBe(fake.sessions[1].url);
    expect(states()).toEqual(["expired", "open"]);
  });

  it("reports a failed read as an error, never as an account without a membership", async () => {
    before = (q) => (q.table === "billing_subscriptions" ? { data: null, error: { code: "57014" } } : undefined);
    subscribed("active");
    await expectHttpError(start(), 500, "internal");
    expect(fake.sessions).toEqual([]);
  });
});

describe("POST /api/billing/checkout", () => {
  const on = () => { vi.stubEnv("MEMBERSHIP_ENABLED", "1"); vi.stubEnv("VERCEL_ENV", ""); vi.stubEnv("STRIPE_PRICE_INDIVIDUAL", "price_server"); };
  const post = async (body: unknown) => {
    const res = await POST(jsonReq("https://app.test/api/billing/checkout", body));
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    return [res.status, await res.json()] as const;
  };
  const good = () => ({ tier: "individual", requestKey: key() });

  it.each([["unset", undefined, ""], ["not exactly 1", "true", ""], ["on in a preview", "1", "preview"]])(
    "answers 404 before any query when the switch is %s", async (_, value, env) => {
      on();
      vi.stubEnv("MEMBERSHIP_ENABLED", value);
      vi.stubEnv("VERCEL_ENV", env);
      expect(await post(good())).toEqual([404, expect.objectContaining({ error: "not_available" })]);
      expect([ctx.touched, vi.mocked(requireUser).mock.calls]).toEqual([[], []]);
    });

  it("answers with the address and nothing else, at the server's price", async () => {
    on();
    expect(await post(good())).toEqual([200, { url: fake.sessions[0].url }]);
    expect(fake.sessions[0].input.priceRef).toBe("price_server");
  });

  it("asks a signed-out caller to sign in", async () => {
    on();
    vi.mocked(requireUser).mockRejectedValue(new HttpError(401, "unauthorized"));
    expect(await post(good())).toEqual([401, expect.objectContaining({ error: "sign_in" })]);
    expect(ctx.touched).toEqual([]);
  });

  it.each<[string, unknown]>([
    ["household", { ...good(), tier: "household" }], ["free", { ...good(), tier: "free" }], ["an unknown tier", { ...good(), tier: "toString" }],
    ["a missing tier", { requestKey: key() }], ["a key that is no uuid", { tier: "individual", requestKey: "1" }], ["no key", { tier: "individual" }],
    ["an amount", { ...good(), amount: 1 }], ["a price", { ...good(), priceRef: "price_mine" }], ["an account", { ...good(), userId: OTHER }],
    ["a return address", { ...good(), successUrl: "https://evil.test" }], ["text", "not json"], ["too much", { ...good(), x: "y".repeat(2_000) }],
  ])("refuses %s", async (_, body) => {
    on();
    expect(await post(body)).toEqual([400, expect.objectContaining({ error: "invalid_request" })]);
    expect(ctx.touched).toEqual([]);
  });

  it("answers 404 when no price is set, and 502 when the provider is not", async () => {
    on();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    ctx.provider = null;
    expect(await post(good())).toEqual([502, expect.objectContaining({ error: "provider_unavailable" })]);
    vi.stubEnv("STRIPE_PRICE_INDIVIDUAL", "");
    expect(await post(good())).toEqual([404, expect.objectContaining({ error: "not_available" })]);
    expect(ctx.touched).toEqual([]);
  });

  it("puts no account id in the answer or the log of a failure", async () => {
    on();
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(fake.provider, "checkout").mockImplementation(offline);
    const [status, body] = await post(good());
    expect([status, log.mock.calls.length]).toEqual([502, 1]);
    expect(JSON.stringify([body, log.mock.calls])).not.toContain(USER);
    expect(JSON.stringify(log.mock.calls)).toContain("stripe_timeout");
  });
});
