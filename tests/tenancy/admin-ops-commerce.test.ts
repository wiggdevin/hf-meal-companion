/** The totals are read with the service role: they add up A's and B's canary rows and name neither. */
import "./local-only";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { LOCAL_READY, localPair, mustInsert, resetRateLimits, runSql } from "./_admin-canary-helpers";
const routeAdmin = vi.hoisted(() => ({ client: null as SupabaseClient | null }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => routeAdmin.client }));
import { GET } from "@/app/api/ops/v1/commerce/route";

const id = randomUUID().replaceAll("-", ""), KEY = "c".repeat(48);
describe.skipIf(!LOCAL_READY)("commerce totals (canary)", () => {
  // A month of its own, so that no other suite's money is in it.
  const [start, end] = ["2001-05-01T00:00:00Z", "2001-06-01T00:00:00Z"];
  const c = localPair("ops-commerce", routeAdmin, async ({ admin, a, b }) => {
    for (const account of [a.id, b.id]) {
      const ref = `canary-${account}-${id}`;
      const customer = await mustInsert<{ id: string }>("billing_customers",
        { account_id: account, provider: "stripe", customer_ref: ref, mode: "live" }, admin);
      await mustInsert("billing_transactions", { provider: "stripe", transaction_ref: ref, customer_id: customer.id, mode: "live",
        kind: "charge", status: "available", currency: "USD", gross_minor: 500, net_minor: 500, occurred_at: "2001-05-05T00:00:00Z" }, admin);
    }
    await mustInsert("billing_reconciliation", { provider: "stripe", mode: "live", period_start: start, period_end: end, currency: "USD", expected_minor: 1000,
      observed_minor: 1000, state: "matched", checked_at: "2001-06-02T00:00:00Z" }, admin);
  });
  beforeEach(() => {
    resetRateLimits();
    for (const [k, v] of [["MEMBERSHIP_ENABLED", "1"], ["VERCEL_ENV", "production"], ["OPS_KEY_COMMERCE", KEY]]) vi.stubEnv(k, v);
  });
  afterAll(() => {
    vi.unstubAllEnvs();
    runSql(`delete from public.billing_transactions where transaction_ref like 'canary-%-${id}';
      delete from public.billing_customers where customer_ref like 'canary-%-${id}';
      delete from public.billing_reconciliation where provider = 'stripe' and mode = 'live' and period_start = '${start}'`);
  });
  it("gives one sum for both accounts and nothing of either", async () => {
    const get = (key: string) => GET(new Request("https://app.test/api/ops/v1/commerce?month=2001-05", { headers: { authorization: `Bearer ${key}` } }));
    expect((await get("x".repeat(48))).status).toBe(401);
    const res = await get(KEY), text = await res.text();
    expect(JSON.parse(text)).toMatchObject({ mode: "live", grossMinor: 1000, reconciled: true });
    for (const secret of ["canary", id, c.a.id, c.b.id]) expect(text).not.toContain(secret);
  });
});
