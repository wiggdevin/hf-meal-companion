/** The payment webhook writes with the service role and no session: it may add its own event row, nothing else. */
import "./local-only";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import Stripe from "stripe";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { LOCAL_READY, localPair, mustInsert, runSql } from "./_admin-canary-helpers";
const routeAdmin = vi.hoisted(() => ({ client: null as SupabaseClient | null }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => routeAdmin.client }));
import { POST } from "@/app/api/billing/webhook/route";

const SECRET = `whsec_${"t".repeat(32)}`;
const id = randomUUID().replaceAll("-", "");
const [canary, sent, customer, subscription] = [`evt_canary${id}`, `evt_sent${id}`, `cus_canary${id}`, `sub_canary${id}`];
const post = (secret: string) => {
  const payload = JSON.stringify({ id: sent, object: "event", type: "customer.subscription.updated", livemode: false,
    created: 2208988800, data: { object: { id: subscription, object: "subscription", customer } } });
  const signature = Stripe.webhooks.generateTestHeaderString({ payload, secret });
  return POST(new Request("https://app.test/api/billing/webhook",
    { method: "POST", body: payload, headers: { "stripe-signature": signature } }));
};
/** Everything billing holds, except the one row this webhook may add. */
const others = () => runSql(`select json_build_array(
  (select json_agg(e order by event_ref) from public.billing_events e where event_ref <> '${sent}'),
  (select json_agg(c order by id) from public.billing_customers c),
  (select json_agg(s order by id) from public.billing_subscriptions s),
  (select json_agg(n order by user_id, feature, source_ref) from public.billing_entitlements n))`);

describe.skipIf(!LOCAL_READY)("payment webhook (canary)", () => {
  beforeAll(() => {
    for (const [key, value] of Object.entries({ MEMBERSHIP_ENABLED: "1", VERCEL_ENV: "development",
      STRIPE_SECRET_KEY: "sk_test_canary1", STRIPE_WEBHOOK_SECRET: SECRET })) vi.stubEnv(key, value);
  });
  afterAll(() => {
    vi.unstubAllEnvs();
    runSql(`delete from public.billing_events where event_ref in ('${sent}', '${canary}');
      delete from public.billing_subscriptions where subscription_ref = '${subscription}';
      delete from public.billing_customers where customer_ref = '${customer}'`);
  });
  localPair("billing-webhook", routeAdmin, async ({ admin, b }) => {
    const at = "2040-01-01T00:00:00Z";
    await mustInsert("billing_events", { provider: "stripe", event_ref: canary, event_type: "invoice.paid",
      object_ref: subscription, mode: "test", occurred_at: at }, admin);
    const { id: customerId } = await mustInsert<{ id: string }>("billing_customers",
      { account_id: b.id, provider: "stripe", customer_ref: customer, mode: "test" }, admin);
    await mustInsert("billing_subscriptions", { customer_id: customerId, provider: "stripe", mode: "test",
      subscription_ref: subscription, price_ref: "price_canary", tier: "individual", state: "active", started_at: at,
      provider_updated_at: at }, admin);
  });

  it("writes nothing for a wrong signature, and one row for a genuine event sent twice", async () => {
    const before = others();
    const stored = () => runSql(`select object_ref || ',' || mode || ',' || attempts from public.billing_events where event_ref = '${sent}'`);
    expect([(await post(`whsec_${"x".repeat(32)}`)).status, stored()]).toEqual([400, ""]);
    expect([(await post(SECRET)).status, (await post(SECRET)).status]).toEqual([200, 200]);
    expect(stored()).toBe(`${subscription},test,0`);
    expect(others()).toBe(before);
  });
});
