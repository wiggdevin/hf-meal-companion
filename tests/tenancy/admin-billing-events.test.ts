/** The billing job works with the service role and no session: A's payment gives A access and leaves B as it was. */
import "./local-only";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProviderSubscription } from "@/lib/billing/contracts";
import { acceptEvent } from "@/lib/server/billing/event-store";
import { LOCAL_READY, cronReq, localPair, mustInsert, resetRateLimits, rowsOf, runSql } from "./_admin-canary-helpers";
const routeAdmin = vi.hoisted(() => ({ client: null as SupabaseClient | null, provider: null as unknown }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => routeAdmin.client }));
vi.mock("@/lib/server/billing/stripe", () => ({ stripeProvider: () => routeAdmin.provider }));
import { POST } from "@/app/api/jobs/billing-events/route";
import { hasPaidFeature, readMembership } from "@/lib/server/billing/entitlements";

const id = randomUUID().replaceAll("-", "");
const [customer, canary, subscription, sent] = [`cus_a${id}`, `cus_canary${id}`, `sub_a${id}`, `evt_a${id}`];
const checkout = randomUUID();
const inDays = (days: number) => new Date(Math.floor(Date.now() / 1000) * 1000 + days * 86_400_000).toISOString();

describe.skipIf(!LOCAL_READY)("billing job (canary)", () => {
  const reads: string[] = [];
  const c = localPair("billing-events", routeAdmin, async ({ admin, a, b }) => {
    await mustInsert("billing_checkouts", { id: checkout, user_id: a.id, tier: "individual", price_ref: "price_tenancy",
      request_key: checkout, session_ref: `cs_a${id}`, expires_at: "2100-01-01T00:00:00Z" }, admin);
    await mustInsert("billing_checkouts", { user_id: b.id, tier: "individual", price_ref: "price_tenancy",
      request_key: canary, session_ref: `cs_canary${id}`, expires_at: "2100-01-01T00:00:00Z" }, admin);
    await mustInsert("billing_customers", { account_id: b.id, provider: "stripe", customer_ref: canary, mode: "test" }, admin);
  });
  beforeEach(() => {
    resetRateLimits();
    for (const [k, v] of [["MEMBERSHIP_ENABLED", "1"], ["VERCEL_ENV", "development"], ["CRON_SECRET", "tenancy-job"],
      ["STRIPE_PRICE_INDIVIDUAL", "price_tenancy"]]) vi.stubEnv(k, v);
    routeAdmin.provider = { retrieve: async (ref: string): Promise<ProviderSubscription> => {
      reads.push(ref);
      return { ref, customerRef: customer, priceRef: "price_tenancy", checkoutRef: checkout, status: "active", paidThrough: inDays(30),
        cancelAtPeriodEnd: false, startedAt: inDays(-1), endedAt: null, providerTime: inDays(-1), live: false };
    }, currentPayment: async () => null };
  });
  afterAll(() => {
    vi.unstubAllEnvs();
    runSql(`delete from public.billing_events where event_ref = '${sent}';
      delete from public.billing_subscriptions where subscription_ref = '${subscription}';
      delete from public.billing_customers where customer_ref in ('${customer}', '${canary}')`);
  });
  const run = async (secret?: string) => (await POST(cronReq("/api/jobs/billing-events", secret, "POST"))).status;
  const everything = async (user: string) => JSON.stringify([await rowsOf("billing_checkouts", user, "*", c.admin),
    await rowsOf("billing_entitlements", user, "*", c.admin), await readMembership(c.admin, user)]);

  it("a stored payment event gives A access once, a repeat changes nothing, and B's canary rows stay", async () => {
    const event = { ref: sent, type: "checkout.session.completed", objectRef: subscription, createdAt: inDays(-1), live: false };
    const b = await everything(c.b.id);
    expect(await acceptEvent(c.admin, "stripe", event)).toBe("stored");
    // Before every other event another suite may have left waiting.
    runSql(`update public.billing_events set received_at = '2001-01-01' where event_ref = '${sent}'`);

    expect([await run(), reads.length, await hasPaidFeature(c.admin, c.a.id, "advanced_reports")]).toEqual([401, 0, false]);
    expect(await run("tenancy-job")).toBe(200);
    expect(await readMembership(c.admin, c.a.id)).toMatchObject({ tier: "individual", status: "active", features: ["advanced_reports"] });
    expect(await hasPaidFeature(c.admin, c.a.id, "advanced_reports")).toBe(true);
    expect(runSql(`select outcome || ':' || attempts from public.billing_events where event_ref = '${sent}'`)).toBe("applied:1");

    const [a, before] = [await everything(c.a.id), reads.filter((ref) => ref === subscription).length];
    expect(await acceptEvent(c.admin, "stripe", event)).toBe("duplicate");
    expect(await run("tenancy-job")).toBe(200);
    expect([await everything(c.a.id), reads.filter((ref) => ref === subscription).length]).toEqual([a, before]);
    expect(await everything(c.b.id)).toBe(b);
    expect(await hasPaidFeature(c.admin, c.b.id, "advanced_reports")).toBe(false);
  });
});
