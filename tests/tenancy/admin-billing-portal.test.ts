import "./local-only";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HAS_DB, LOCAL_READY, authReq, localPair, mustInsert, resetRateLimits, runSql } from "./_admin-canary-helpers";
const routeAdmin = vi.hoisted(() => ({ client: null as SupabaseClient | null, portal: vi.fn() }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => routeAdmin.client }));
vi.mock("@/lib/server/billing/stripe", async (orig) => ({
  ...(await orig<typeof import("@/lib/server/billing/stripe")>()), stripeProvider: () => ({ portal: routeAdmin.portal }),
}));
import { POST as PORTAL } from "@/app/api/billing/portal/route";
// The bookkeeping outlives the account and the server's own role may not delete it, so the rows go by SQL.
describe.skipIf(!LOCAL_READY || !HAS_DB)("billing page (canary)", () => {
  const ref = { a: `cus_${crypto.randomUUID()}`, b: `cus_canary_${crypto.randomUUID()}` };
  const c = localPair("portal", routeAdmin, async ({ admin, b }) => {
    await mustInsert("billing_customers", { account_id: b.id, provider: "stripe", customer_ref: ref.b, mode: "test" }, admin);
  }, () => { runSql(`delete from public.billing_customers where customer_ref in ('${ref.a}', '${ref.b}')`); });
  beforeEach(() => {
    resetRateLimits(); routeAdmin.portal.mockReset().mockImplementation(async (customer: string) => ({ url: `https://pay.test/${customer}` }));
    vi.stubEnv("MEMBERSHIP_ENABLED", "1"); vi.stubEnv("VERCEL_ENV", "");
  });
  afterAll(() => vi.unstubAllEnvs());
  const open = async () => {
    const res = await PORTAL(authReq(c.a, "/api/billing/portal", { body: { customerRef: ref.b, userId: c.b.id }, headers: { "x-real-ip": "10.0.0.9" } }));
    return { status: res.status, body: await res.json() as { url?: string; error?: string } };
  };
  it("A without a customer gets nothing, although A names B's", async () => {
    expect(await open()).toMatchObject({ status: 409, body: { error: "no_membership" } });
    expect(routeAdmin.portal).not.toHaveBeenCalled();
  });
  it("A with a customer gets A's own page", async () => {
    await mustInsert("billing_customers", { account_id: c.a.id, provider: "stripe", customer_ref: ref.a, mode: "test" }, c.admin);
    expect(await open()).toEqual({ status: 200, body: { url: `https://pay.test/${ref.a}` } });
    expect(routeAdmin.portal.mock.calls).toEqual([[ref.a]]);
  });
});
