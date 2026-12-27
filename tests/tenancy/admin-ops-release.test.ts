import "./local-only";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminClient, must, resetRateLimits } from "./_admin-canary-helpers";
const routeAdmin = vi.hoisted(() => ({ client: null as SupabaseClient | null }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => routeAdmin.client }));
import { GET } from "@/app/api/ops/v1/releases/current/route";
const LOCAL = (process.env.SUPABASE_TEST_URL ?? "").startsWith("http://127.0.0.1")
  && Boolean(process.env.SUPABASE_TEST_SERVICE_ROLE_KEY), KEY = "r".repeat(48);
describe.skipIf(!LOCAL)("release identity (canary)", () => {
  let admin: SupabaseClient;
  const canary = `canary-${crypto.randomUUID()}`;
  beforeAll(async () => {
    admin = adminClient(); routeAdmin.client = admin;
    for (const [k, v] of [["MEMBERSHIP_ENABLED", "1"], ["VERCEL_ENV", "production"], ["OPS_KEY_RELEASE", KEY],
      ["VERCEL_GIT_COMMIT_SHA", "a".repeat(40)]]) vi.stubEnv(k, v);
    // Stored as done, so that no other test can claim it. The server's own role may not delete events.
    const now = new Date().toISOString();
    await must(admin.from("billing_events").insert({ provider: "fake", event_ref: canary, event_type: canary,
      object_ref: canary, mode: "test", occurred_at: now, processed_at: now, outcome: "canary" }));
  });
  afterAll(() => { vi.unstubAllEnvs(); });
  it("is ready on the migrated database and returns nothing of a stored row", async () => {
    resetRateLimits();
    const res = await GET(new Request("https://app.test/api/ops/v1/releases/current",
      { headers: { authorization: `Bearer ${KEY}` } }));
    const text = await res.text();
    expect(res.status).toBe(200); expect(text).not.toContain(canary);
    expect(JSON.parse(text)).toMatchObject({ ready: true, commitSha: "a".repeat(40) });
  });
});
