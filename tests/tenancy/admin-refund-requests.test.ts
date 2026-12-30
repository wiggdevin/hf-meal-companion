/** Refund requests on the local database: the real routes ask for A's own payment, whatever A names, and the list never says who. */
import "./local-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { HAS_DB, LOCAL_READY, authReq, localPair, mustInsert, resetRateLimits, runSql } from "./_admin-canary-helpers";
const routeAdmin = vi.hoisted(() => ({ client: null as SupabaseClient | null }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => routeAdmin.client }));
vi.mock("@/lib/server/billing/stripe", async (orig) => ({
  ...(await orig<typeof import("@/lib/server/billing/stripe")>()),
  stripeProvider: () => ({ refundable: async (customer: string) => ({ chargeRef: customer.replace("cus_", "ch_"), amountMinor: 1250, currency: "USD" }) }),
}));
import { GET as OWN, POST as ASK } from "@/app/api/billing/refund/route";
import { GET as LIST } from "@/app/api/ops/v1/refunds/route";
import { GET as ONE } from "@/app/api/ops/v1/refunds/[ref]/route";

const KEY = "r".repeat(48);
describe.skipIf(!LOCAL_READY || !HAS_DB)("refund requests (canary)", () => {
  const mark = crypto.randomUUID().replaceAll("-", ""), ref = { a: `a${mark}`, b: `b${mark}` };
  const c = localPair("refunds", routeAdmin, async ({ admin, a, b }) => {
    const at = new Date().toISOString();
    for (const [user, name] of [[a.id, ref.a], [b.id, ref.b]] as const) {
      const customer_id = crypto.randomUUID(), scope = { provider: "stripe", mode: "test" };
      await mustInsert("billing_customers", { id: customer_id, account_id: user, customer_ref: `cus_${name}`, ...scope }, admin);
      await mustInsert("billing_subscriptions", { customer_id, ...scope, subscription_ref: `sub_${name}`, price_ref: "price_1", tier: "individual",
        state: "active", cancel_at_end: true, started_at: at, provider_updated_at: at }, admin);
      await mustInsert("billing_transactions", { customer_id, ...scope, transaction_ref: `txn_${name}`, kind: "charge", status: "available", currency: "USD",
        gross_minor: 1250, fee_minor: 0, net_minor: 1250, charge_ref: `ch_${name}`, occurred_at: at }, admin);
    }
  }, () => {
    const mine = `(select id from public.billing_customers where customer_ref in ('cus_${ref.a}', 'cus_${ref.b}'))`;
    runSql(`delete from public.billing_refund_requests where charge_ref in ('ch_${ref.a}', 'ch_${ref.b}');
      delete from public.billing_transactions where customer_id in ${mine}; delete from public.billing_subscriptions where customer_id in ${mine};
      delete from public.billing_customers where customer_ref in ('cus_${ref.a}', 'cus_${ref.b}')`);
  });
  beforeEach(() => {
    resetRateLimits();
    for (const [k, v] of Object.entries({ MEMBERSHIP_ENABLED: "1", VERCEL_ENV: "development", REFUND_REQUEST_DAYS: "10", OPS_KEY_CASES: KEY })) vi.stubEnv(k, v);
  });
  afterAll(() => vi.unstubAllEnvs());

  it("A asks for A's payment while naming B's, and the list holds that one without the account", async () => {
    const res = await ASK(authReq(c.a, "/api/billing/refund", { body: { userId: c.b.id, chargeRef: `ch_${ref.b}` } }));
    expect([res.status, await res.json()]).toEqual([200, { state: "asked", amountMinor: null, currency: null }]);
    const theirs = await OWN(authReq(c.b, "/api/billing/refund"));
    expect(await theirs.json()).toEqual({ state: "available", amountMinor: 1250, currency: "USD" });
    const text = await (await LIST(new Request("https://app.test/api/ops/v1/refunds", { headers: { authorization: `Bearer ${KEY}` } }))).text();
    expect([text.includes(`ch_${ref.a}`), text.includes(`ch_${ref.b}`)]).toEqual([true, false]);
    const listed = (JSON.parse(text) as { requests: { ref: string; chargeRef: string }[] }).requests.find((r) => r.chargeRef === `ch_${ref.a}`)!;
    const one = await (await ONE(new Request(`https://app.test/api/ops/v1/refunds/${listed.ref}`, { headers: { authorization: `Bearer ${KEY}` } }),
      { params: Promise.resolve({ ref: listed.ref }) })).text();
    expect(JSON.parse(one)).toMatchObject({ request: listed });
    for (const secret of [c.a.id, c.b.id, `cus_${ref.a}`, `sub_${ref.a}`]) expect(text + one).not.toContain(secret);
  });
});
