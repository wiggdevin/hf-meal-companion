// write_target_revision_if_active against the real database.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createTestUsers, HAS_BRANCH, resetUser } from "../helpers/supabase";
import { recomputeDerivedTarget } from "@/lib/server/target-recompute";
import { SAFETY_CONDITION_TEXT } from "@/lib/profile/rate-eligibility";
import { dbDay, dbRow, seedDbProfile } from "./_db-harness";

const run = HAS_BRANCH ? describe : describe.skip;
const row = (effective_from: string, kcal: number) => dbRow({ effective_from, kcal_min: 1430, kcal_min_source: "macro_minimum" },
  { training: dbDay(145, Math.round((kcal - 145 * 4 - 52 * 9) / 4), 52),
    rest: dbDay(145, Math.round((kcal - 196 - 145 * 4 - 52 * 9) / 4), 52) });

run("write_target_revision_if_active", () => {
  let [client, admin]: SupabaseClient[] = [];
  let userId = "";
  const ifA = (d: string, kcal: number, p_expected_id: string | null, extra = {}) =>
    admin.rpc("write_target_revision_if_active", { p_user_id: userId, p_row: row(d, kcal), p_expected_id, ...extra });
  const raw = (p_row: Record<string, unknown>) => admin.rpc("write_target_revision", { p_user_id: userId, p_row });
  const rec = () => recomputeDerivedTarget(client, userId, { today: "2026-10-03" });
  beforeAll(async () => { const u = await createTestUsers(); [client, admin, userId] = [u.a.client, u.admin, u.a.userId];
    await resetUser(userId); });
  afterAll(async () => { if (userId) await resetUser(userId); });

  it("writes when null was expected, then refuses a stale expectation", async () => {
    const first = await ifA("2026-09-22", 2104, null);
    expect(first.error).toBeNull();
    const firstId = (first.data as { id: string }).id;
    expect(firstId).toBeTruthy();
    expect((await ifA("2026-10-03", 1960, null)).data).toEqual({ conflict: true, active_id: firstId });
    const cur = await ifA("2026-10-03", 1960, firstId);
    expect([cur.error, cur.data]).toEqual([null, expect.objectContaining({ kcal_train: 1960, effective_from: "2026-10-03" })]);
    expect(((await client.from("target_profiles").select("kcal_train").eq("user_id", userId).order("rev")).data ?? [])
      .map((r) => r.kcal_train)).toEqual([2104, 1960]);
  });
  it("recompute end to end: replaces a stale derived revision, then is a no-op", async () => {
    await resetUser(userId);
    await seedDbProfile(admin, userId, { body_fat_pct: 32 });
    const stale = await raw({ ...row("2026-09-22", 2104), kcal_min: 1200, kcal_min_source: "legacy_default" });
    expect(stale.error).toBeNull();
    const sRow = await client.from("user_settings").select("rev").eq("user_id", userId).single();
    const staleId = (stale.data as { id: string }).id;
    const fenced = await ifA("2026-10-03", 1960, staleId, { p_expected_settings_rev: Number(sRow.data?.rev ?? 0) + 1 });
    expect([fenced.error, fenced.data]).toEqual([null, expect.objectContaining({ conflict: true, active_id: staleId })]);
    expect((await client.from("target_profiles").select("id", { count: "exact", head: true }).eq("user_id", userId)).count)
      .toBe(1);
    const out = await rec();
    expect([out.status, out.active]).toEqual(["written", expect.objectContaining({ kcal_train: 1960, kcal_rest: 1764,
      kcal_min: 1430, effective_from: "2026-10-03", formula_name: "profile-energy-v1" })]);
    await expect(rec()).resolves.toMatchObject({ status: "unchanged" });
  });
  it("recompute end to end: keeps a manual pin and skips an adaptive revision", async () => {
    await resetUser(userId);
    await seedDbProfile(admin, userId, { body_fat_pct: 32, activity_level: "light" });
    await raw({ ...row("2026-09-22", 2104), target_source: "manual", pin_training_kcal: 2104 });
    const pin = await rec();
    expect([pin.status, pin.active]).toEqual(["written", expect.objectContaining({
      target_source: "manual", pin_training_kcal: 2104, input_activity_level: "light" })]);
    await expect(rec()).resolves.toMatchObject({ status: "unchanged" });
    await raw({ ...row("2026-10-03", 2000), formula_name: "adaptive-tdee-v1" });
    await expect(rec()).resolves.toMatchObject({ status: "skipped", reason: "authoritative_formula" });
  });
  it.each([
    ["a cleared height", { height_cm: null }, {}],
    ["a pin under today's floor", {}, { pin_protein_g: 100, kcal_min: 1200,
      training_macros: { kcal: 1500, protein: 100, carbs: 150, fat: 56 },
      rest_macros: { kcal: 1500, protein: 100, carbs: 150, fat: 56 } }],
  ])("a new pace hold with %s still ends the pace", async (_name, settingsOver, rowOver) => {
    await resetUser(userId);
    await seedDbProfile(admin, userId, { body_fat_pct: 32, ...settingsOver });
    expect((await raw({ ...row("2026-09-22", 2104), goal_rate_bp_week: -50, ...rowOver })).error).toBeNull();
    expect((await admin.from("constraint_profiles").upsert({
      user_id: userId, conditions: [SAFETY_CONDITION_TEXT.pregnant] })).error).toBeNull();
    const out = await rec();
    expect(["written", "skipped"]).toContain(out.status);
    expect(out.active).toMatchObject({ goal_rate_bp_week: 0 });
  });
});
