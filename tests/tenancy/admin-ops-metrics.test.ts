import "./local-only";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminClient, must, mustInsert, resetRateLimits } from "./_admin-canary-helpers";
const routeAdmin = vi.hoisted(() => ({ client: null as SupabaseClient | null }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => routeAdmin.client }));
import { GET as METRICS } from "@/app/api/ops/metrics/route";
const LOCAL = (process.env.SUPABASE_TEST_URL ?? "").startsWith("http://127.0.0.1")
  && Boolean(process.env.SUPABASE_TEST_SERVICE_ROLE_KEY), TOKEN = "c".repeat(48);
describe.skipIf(!LOCAL)("ops metrics (canary)", () => {
  let admin: SupabaseClient, bId = "";
  const canary = `canary-${crypto.randomUUID()}`, email = `${canary}@example.test`;
  beforeAll(async () => {
    admin = adminClient(); routeAdmin.client = admin; vi.stubEnv("OPS_METRICS_TOKEN", TOKEN);
    const created = await must(admin.auth.admin.createUser({ email, password: `local-${crypto.randomUUID()}-A1!`,
      email_confirm: true }));
    if (!created.data.user) throw new Error("user create failed");
    bId = created.data.user.id; const now = new Date().toISOString();
    await mustInsert("log_entries", { id: crypto.randomUUID(), user_id: bId, note: canary, eaten_at: now, tz: "UTC",
      local_date: now.slice(0, 10), slot: "lunch", method: "text" }, admin);
  });
  afterAll(async () => { vi.unstubAllEnvs(); if (bId) await admin.auth.admin.deleteUser(bId); });
  it("returns aggregates with none of B's row data", async () => {
    resetRateLimits();
    const res = await METRICS(new Request("https://app.test/api/ops/metrics?days=7",
      { headers: { authorization: `Bearer ${TOKEN}` } }));
    const text = await res.text(); expect(res.status).toBe(200);
    for (const secret of [canary, email, bId]) expect(text).not.toContain(secret);
    expect(JSON.parse(text)).toHaveProperty("log_entries_by_day_method");
  });
  it("returns no data without the bearer", async () => {
    resetRateLimits(); const res = await METRICS(new Request("https://app.test/api/ops/metrics"));
    expect(res.status).toBe(401); expect(await res.text()).not.toContain("signups");
  });
});
