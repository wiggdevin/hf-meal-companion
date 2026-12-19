/** HTTP-layer cross-user denial for /api/export: user B sees none of user A's meal, body-data or body-profile rows. */
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createChunks, stringToBase64URL } from "@supabase/ssr";
import { createTestUsers, HAS_BRANCH, resetUser } from "../helpers/supabase";
import type { NutrientCode } from "@/lib/nutrients/codes";
import { expectJson, exportReq } from "./_helpers";

vi.mock("server-only", () => ({}));
const { GET } = await import("../../app/api/export/route");
const { flattenMeals } = await import("@/lib/server/export-meals");
const { computeSnapshot } = await import("@/lib/nutrients/snapshot");
const run = HAS_BRANCH ? describe : describe.skip;
describe("flattenMeals", () => {
  const v = (amount: number | null, unit: string) =>
    ({ amount, unit, basis: "per_100g", source: "usda", source_version: "1", revision_id: 1 });
  const p = (over: Partial<Record<NutrientCode, number | null>>) => over as Record<NutrientCode, number | null>;
  const meta = { source: "usda", source_version: "sr28", revision_id: 7 };
  it("reads macro columns from snapshots and keeps unknown nutrients null", () => {
    expect(flattenMeals([{ id: "e1", tz: "America/Los_Angeles", log_items: [{ seq: 1, qty: 1, unit: "cup", grams: 240,
      food_ref_id: "f1", snapshot: { energy_kcal: v(120, "kcal"), protein: v(8, "g"), carbohydrate: v(12, "g"),
        fat_total: v(null, "g") } }] }])).toEqual([{ id: "e1", tz: "America/Los_Angeles", seq: 1, qty: 1, unit: "cup",
      grams: 240, food_ref_id: "f1", energy_kcal: 120, protein_g: 8, carbohydrate_g: 12, fat_g: null }]);
    const snap = computeSnapshot(p({ energy_kcal: 165, protein: 31, carbohydrate: 0, fat_total: 3.6, fiber_total: null }), 150, meta);
    const [row] = flattenMeals([{ id: "e2", tz: "UTC", log_items: [{ seq: 1, grams: 150, snapshot: snap }] }]);
    const [miss] = flattenMeals([{ id: "e3", tz: "UTC", log_items: [{ seq: 1, grams: 100,
      snapshot: computeSnapshot(p({ energy_kcal: 50, protein: null }), 100, meta) }] }]);
    expect(row).toMatchObject({ energy_kcal: 247.5, protein_g: 46.5, carbohydrate_g: 0, fat_g: 5.4 });
    expect(miss).toMatchObject({ energy_kcal: 50, protein_g: null, carbohydrate_g: null, fat_g: null });
  });
});
// createRequestClient reads the session Cookie only (chunked sb-<ref>-auth-token, base64url JSON).
function sessionCookieHeader(session: unknown): string {
  const ref = new URL(process.env.SUPABASE_TEST_URL ?? "https://ref.supabase.co").hostname.split(".")[0];
  return createChunks(`sb-${ref}-auth-token`, `base64-${stringToBase64URL(JSON.stringify(session))}`)
    .map((c) => `${c.name}=${encodeURIComponent(c.value)}`).join("; ");
}
const get = (kind: string, cookie?: string) => exportReq(`kind=${kind}&format=json`, cookie);
run("GET /api/export cross-user denial", () => {
  let aCookie = "", bCookie = "";
  beforeAll(async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.SUPABASE_TEST_URL;
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = process.env.SUPABASE_TEST_ANON_KEY;
    const { a, b, admin } = await createTestUsers(), ok = (r: { error: unknown }) => expect(r.error).toBeNull();
    await Promise.all([resetUser(a.userId), resetUser(b.userId)]);
    ok(await admin.from("user_settings").upsert({ user_id: a.userId, first_opened_at: "2026-09-01T00:00:00.000Z",
      height_cm: 165, birth_year: 1996, sex: "female", body_fat_pct: 25 }).select("user_id").single());
    ok(await admin.from("log_entries").insert({ id: randomUUID(), user_id: a.userId, local_date: "2026-09-11",
      tz: "America/Los_Angeles", eaten_at: "2026-09-11T18:00:00Z", slot: "meal-2", method: "search" }).select("id").single());
    const src = await admin.from("health_sources")
      .insert({ id: randomUUID(), user_id: a.userId, kind: "manual", device_label: "Withings" }).select("id").single();
    ok(src);
    ok(await admin.from("health_samples").insert({ id: randomUUID(), user_id: a.userId, source_id: src.data?.id,
      type: "body_mass", value: 57.6, unit: "kg", start_time: "2026-09-11T11:12:00Z", end_time: "2026-09-11T11:12:00Z",
      tz: "America/Los_Angeles", device_label: "Withings" }).select("id").single());
    const [sA, sB] = await Promise.all([a.client.auth.getSession(), b.client.auth.getSession()]);
    expect([sA.data.session, sB.data.session].every(Boolean)).toBe(true);
    [aCookie, bCookie] = [sessionCookieHeader(sA.data.session), sessionCookieHeader(sB.data.session)];
  });
  it("401s without a session and hides A's meal rows from B", async () => {
    expect(await expectJson(await GET(get("meals")), 401)).toMatchObject({ error: "unauthorized" });
    expect(await expectJson(await GET(get("meals", bCookie)), 200)).toMatchObject({ rows: [] });
  });
  it.each([
    ["body-data", { local_date: "2026-09-11", steps: null, body_mass_kg: 57.6 }],
    ["body-profile", { height_cm: 165, birth_year: 1996, sex: "female", body_fat_pct: 25 }],
  ])("401s %s with no session, and hands B none of A's rows", async (kind, expected) => {
    expect((await GET(get(kind))).status).toBe(401);
    expect(await expectJson(await GET(get(kind, aCookie)), 200)).toMatchObject({ rows: [expected] });
    expect(await expectJson(await GET(get(kind, bCookie)), 200)).toMatchObject({ rows: [] });
  });
});
