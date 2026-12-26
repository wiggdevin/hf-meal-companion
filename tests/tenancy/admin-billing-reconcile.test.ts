/** The reconciliation works with the service role and no session: it stores A's payment and leaves B's rows as they were. */
import "./local-only";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProviderMovement } from "@/lib/billing/contracts";
import { LOCAL_READY, cronReq, localPair, mustInsert, resetRateLimits, runSql } from "./_admin-canary-helpers";
const routeAdmin = vi.hoisted(() => ({ client: null as SupabaseClient | null, provider: null as unknown }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => routeAdmin.client }));
vi.mock("@/lib/server/billing/stripe", () => ({ stripeProvider: () => routeAdmin.provider }));
import { POST } from "@/app/api/jobs/billing-reconcile/route";

const id = randomUUID().replaceAll("-", "");
const [customer, canary, paid] = [`cus_a${id}`, `cus_canary${id}`, `txn_a${id}`];

describe.skipIf(!LOCAL_READY)("billing reconciliation (canary)", () => {
  const now = new Date().toISOString();
  localPair("billing-reconcile", routeAdmin, async ({ admin, a, b }) => {
    for (const [account, ref] of [[a.id, customer], [b.id, canary]]) {
      const { id: customerId } = await mustInsert<{ id: string }>("billing_customers",
        { account_id: account, provider: "stripe", customer_ref: ref, mode: "test" }, admin);
      if (ref === canary) {
        await mustInsert("billing_transactions", { provider: "stripe", transaction_ref: canary, customer_id: customerId, mode: "test",
          kind: "charge", status: "pending", currency: "USD", gross_minor: 5, net_minor: 5, occurred_at: now }, admin);
      }
    }
  });
  beforeEach(() => {
    resetRateLimits();
    for (const [k, v] of [["MEMBERSHIP_ENABLED", "1"], ["VERCEL_ENV", "development"], ["CRON_SECRET", "tenancy-job"]]) vi.stubEnv(k, v);
    const movement: ProviderMovement = { ref: paid, kind: "charge", status: "available", customerRef: customer, subscriptionRef: null,
      sourceRef: null, chargeRef: null, grossMinor: 7, feeMinor: 0, taxMinor: 0, netMinor: 7, currency: "USD", occurredAt: now, availableAt: now,
      payoutRef: null, live: false };
    routeAdmin.provider = { movements: async ({ from, to }: { from: string; to: string }) =>
      ({ movements: now >= from && now < to ? [movement] : [], nextCursor: null }) };
  });
  afterAll(() => {
    vi.unstubAllEnvs();
    runSql(`delete from public.billing_transactions where transaction_ref in ('${paid}', '${canary}');
      delete from public.billing_customers where customer_ref in ('${customer}', '${canary}');
      delete from public.billing_reconciliation where provider = 'stripe' and mode = 'test' and period_end > now() - interval '40 days' and period_start <= now()`);
  });
  const stored = (ref: string) => runSql(`select t.*, c.customer_ref from public.billing_transactions t
    join public.billing_customers c on c.id = t.customer_id where t.transaction_ref = '${ref}'`);

  it("stores A's payment under A's customer, tells nobody whose it was, and leaves B's canary row", async () => {
    const before = stored(canary);
    expect((await POST(cronReq("/api/jobs/billing-reconcile", undefined, "POST"))).status).toBe(401);
    expect(stored(paid)).toBe("");
    const res = await POST(cronReq("/api/jobs/billing-reconcile", "tenancy-job", "POST"));
    const text = await res.text();
    expect([res.status, stored(paid).endsWith(customer), stored(canary)]).toEqual([200, true, before]);
    expect(text).not.toContain(id);
    expect(JSON.parse(text)).toMatchObject({ failed: 0, periods: [{ state: "pending" }, {}] });
  });
});
