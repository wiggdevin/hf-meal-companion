/** The paid gate reads with the service role, the report with the account's own session: A never sees B's access or data. */
import "./local-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { LOCAL_READY, authReq, localPair, must, mustInsert, resetRateLimits, type LocalAccount } from "./_admin-canary-helpers";
const routeAdmin = vi.hoisted(() => ({ client: null as SupabaseClient | null }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => routeAdmin.client }));
import { GET as MEMBERSHIP } from "@/app/api/billing/membership/route";
import { GET as REPORT } from "@/app/api/reports/advanced/route";
import { requirePaidFeature } from "@/lib/server/billing/access";
import type { AdvancedReport } from "@/lib/server/reports/advanced";

const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
const today = inDays(0).slice(0, 10);

describe.skipIf(!LOCAL_READY)("membership and the advanced report (canary)", () => {
  const seed = async (admin: SupabaseClient, userId: string, kg: number, loggedDaysAgo: number[]) => {
    const source = await mustInsert<{ id: string }>("health_sources", { user_id: userId, kind: "manual", device_label: "Scale" }, admin);
    for (const n of [2, 9, 16, 23]) {
      const at = `${inDays(-n).slice(0, 10)}T12:00:00Z`;
      await mustInsert("health_samples", { user_id: userId, source_id: source.id, type: "body_mass", unit: "kg",
        value: kg + n / 7, tz: "UTC", start_time: at, end_time: at }, admin);
    }
    for (const n of loggedDaysAgo) {
      const date = inDays(-n).slice(0, 10);
      await mustInsert("log_entries", { id: crypto.randomUUID(), user_id: userId, eaten_at: `${date}T12:00:00Z`, tz: "UTC", local_date: date,
        slot: "meal-1", method: "search" }, admin);
    }
  };
  const c = localPair("membership", routeAdmin, async ({ admin, a, b }) => {
    await seed(admin, a.id, 70, [2, 3]);
    await seed(admin, b.id, 200, [4, 5, 6]);
    await mustInsert("billing_entitlements", { user_id: a.id, feature: "advanced_reports", source_ref: crypto.randomUUID(), mode: "test",
      source_kind: "grant", valid_from: inDays(-1), valid_until: inDays(30) }, admin);
  });
  beforeEach(() => {
    resetRateLimits(); vi.stubEnv("MEMBERSHIP_ENABLED", "1"); vi.stubEnv("VERCEL_ENV", "development");
  });
  afterAll(() => vi.unstubAllEnvs());
  const get = async (route: (r: Request) => Promise<Response>, who: LocalAccount, claimedId?: string) => {
    const res = await route(authReq(who, `/api/x?date=${today}`, claimedId ? { claimedId } : {}));
    return { status: res.status, body: await res.json() as Record<string, unknown> };
  };

  it("A has the paid feature and B has not", async () => {
    expect((await get(MEMBERSHIP, c.a)).body).toMatchObject({ features: ["advanced_reports"] });
    expect(await get(MEMBERSHIP, c.b)).toMatchObject({ status: 200, body: { tier: "free", features: [] } });
    expect(await get(REPORT, c.b)).toMatchObject({ status: 403, body: { error: "membership_required" } });
    expect(await get(REPORT, c.b, c.a.id)).toMatchObject({ status: 409, body: { error: "account_mismatch" } });
  });

  it("A's report holds A's days and weigh-ins only", async () => {
    const { status, body } = await get(REPORT, c.a);
    const report = body as unknown as AdvancedReport;
    expect([status, report.loggedDays, report.weight]).toEqual([200, 2, { kgPerWeek: -1, weighIns: 4 }]);
  });

  it("A loses the report at the next request after access is revoked", async () => {
    await expect(requirePaidFeature(c.a.id, "advanced_reports")).resolves.toBeUndefined();
    await must(c.admin.from("billing_entitlements").update({ revoked_at: inDays(0) }).eq("user_id", c.a.id));
    expect(await get(REPORT, c.a)).toMatchObject({ status: 403, body: { error: "membership_required" } });
    expect((await get(MEMBERSHIP, c.a)).body).toMatchObject({ features: [] });
  });
});
