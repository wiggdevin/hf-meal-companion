import "./local-only";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fakeCheckoutProvider } from "../helpers/checkout-fakes";
import { HAS_DB, LOCAL_READY, authReq, localPair, mustInsert, resetRateLimits, rowsOf, runSql } from "./_admin-canary-helpers";
const routeAdmin = vi.hoisted(() => ({ client: null as SupabaseClient | null, provider: null as unknown }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => routeAdmin.client }));
vi.mock("@/lib/server/billing/stripe", async (orig) => ({
  ...(await orig<typeof import("@/lib/server/billing/stripe")>()), stripeProvider: () => routeAdmin.provider,
}));
import { POST as CHECKOUT } from "@/app/api/billing/checkout/route";
describe.skipIf(!LOCAL_READY)("membership checkout (canary)", () => {
  const canaryKey = crypto.randomUUID(), fake = fakeCheckoutProvider();
  const c = localPair("checkout", routeAdmin, async ({ admin, b }) => {
    await mustInsert("billing_checkouts", { user_id: b.id, tier: "individual", price_ref: "price_canary", request_key: canaryKey,
      session_ref: `cs_canary_${canaryKey.replaceAll("-", "")}`, expires_at: "2100-01-01T00:00:00Z" }, admin);
  });
  beforeEach(() => {
    resetRateLimits(); routeAdmin.provider = fake.provider;
    vi.stubEnv("MEMBERSHIP_ENABLED", "1"); vi.stubEnv("VERCEL_ENV", ""); vi.stubEnv("STRIPE_PRICE_INDIVIDUAL", "price_tenancy");
  });
  afterAll(() => vi.unstubAllEnvs());
  const buy = async (requestKey: string = crypto.randomUUID()) => {
    const res = await CHECKOUT(authReq(c.a, "/api/billing/checkout", { body: { tier: "individual", requestKey }, headers: { "x-real-ip": "10.0.0.9" } }));
    return { status: res.status, body: await res.json() as { url?: string; error?: string } };
  };
  it("A's clicks at the same time open one checkout, under A only", async () => {
    const before = await rowsOf("billing_checkouts", c.b.id, "*", c.admin);
    const answers = await Promise.all([buy(), buy(), buy()]);
    expect(answers.map((a) => a.status)).toEqual([200, 200, 200]);
    expect([new Set(answers.map((a) => a.body.url)).size, fake.sessions.length]).toEqual([1, 1]);
    expect(await rowsOf("billing_checkouts", c.a.id, "*", c.admin)).toEqual([expect.objectContaining({
      user_id: c.a.id, state: "open", price_ref: "price_tenancy", session_ref: fake.sessions[0].ref })]);
    expect(await rowsOf("billing_checkouts", c.b.id, "*", c.admin)).toEqual(before);
  });
  it("a changed price replaces A's checkout, and an expired one is refused by its key", async () => {
    vi.stubEnv("STRIPE_PRICE_INDIVIDUAL", "price_changed");
    const requestKey = crypto.randomUUID();
    expect((await buy(requestKey)).body.url).toBe(fake.sessions[1].url);
    fake.sessions[1].state = "expired";
    expect(await buy(requestKey)).toMatchObject({ status: 400, body: { error: "invalid_request" } });
    const rows = await rowsOf("billing_checkouts", c.a.id, "state", c.admin) as { state: string }[];
    expect(rows.map((r) => r.state).sort()).toEqual(["expired", "failed"]);
  });
  it("A cannot use B's request key, and B's canary row is unchanged", async () => {
    const before = await rowsOf("billing_checkouts", c.b.id, "*", c.admin);
    expect(await buy(canaryKey)).toMatchObject({ status: 400, body: { error: "invalid_request" } });
    expect(await rowsOf("billing_checkouts", c.b.id, "*", c.admin)).toEqual(before);
  });
  // The bookkeeping outlives the account, and the server's own role may not delete it.
  it.skipIf(!HAS_DB)("A with a running subscription is refused", async () => {
    const customer = await mustInsert<{ id: string }>("billing_customers", { account_id: c.a.id, provider: "stripe",
      customer_ref: `cus_${crypto.randomUUID()}`, mode: "test" }, c.admin);
    await mustInsert("billing_subscriptions", { customer_id: customer.id, provider: "stripe", mode: "test",
      subscription_ref: `sub_${crypto.randomUUID()}`, price_ref: "price_tenancy", tier: "individual", state: "active",
      started_at: "2040-01-01T00:00:00Z", provider_updated_at: "2040-01-01T00:00:00Z" }, c.admin);
    try {
      expect(await buy()).toMatchObject({ status: 409, body: { error: "already_member" } });
    } finally {
      runSql(`delete from public.billing_subscriptions where customer_id = '${customer.id}';
        delete from public.billing_customers where id = '${customer.id}'`);
    }
  });
});
