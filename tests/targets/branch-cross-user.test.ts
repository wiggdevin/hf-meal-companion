// Cross-user denial and percent/floor authority on a real branch [needs branch].
import { beforeAll, describe, expect, it } from "vitest";
import { adminClient, createTestUsers, HAS_BRANCH, resetUser } from "@/tests/helpers/supabase";
import { seedFloorProfile } from "@/tests/helpers/floor-profile";
import { TargetBelowFloorError } from "@/lib/server/target-write-errors";
import { authorTargets, FloorViolationError, writeDerivedTargets } from "@/lib/server/targets";
import { completeSettings, WEEKDAYS } from "./_harness";

const run = HAS_BRANCH ? describe : describe.skip;

run("cross-user denial and percent authority on a real branch", () => {
  let admin: ReturnType<typeof adminClient>;
  let users: Awaited<ReturnType<typeof createTestUsers>>;
  let floors: { proteinGMin: number; fatGMin: number };
  const auth = (body: Parameters<typeof authorTargets>[2]) => authorTargets(users.a.client, users.a.userId, body);
  const rowsOn = async (d: string) =>
    (await admin.from("target_profiles").select("id").eq("user_id", users.a.userId).eq("effective_from", d)).data;

  beforeAll(async () => {
    admin = adminClient();
    users = await createTestUsers();
    await Promise.all([resetUser(users.a.userId), resetUser(users.b.userId)]);
    await seedFloorProfile(admin, users.a.userId, { birth_year: 1996, height_cm: 165, weight_kg: 60, sex: "female", goal: "recomp" });
    await writeDerivedTargets(users.a.client, users.a.userId, {
      settings: completeSettings(), latestWeighInKg: null, today: "2026-09-11", trainingWeekdays: WEEKDAYS });
    const s = await admin.from("target_profiles").select("protein_g_min, fat_g_min").eq("user_id", users.a.userId).single();
    expect(s.error).toBeNull();
    floors = { proteinGMin: Number(s.data?.protein_g_min), fatGMin: Number(s.data?.fat_g_min) };
    await admin.from("expenditure_estimates").insert({ user_id: users.a.userId, local_date: "2026-09-11",
      status: "estimating", tdee_kcal: 2250, confidence: 1, engine_version: "exp-1.0.0" });
    await admin.from("target_proposals").insert({ user_id: users.a.userId, week_start: "2026-10-05",
      status: "pending", proposed: {} });
  });
  it("shows user B nothing on either estimator table (criterion 13)", async () => {
    for (const t of ["expenditure_estimates", "target_proposals"]) {
      expect((await users.b.client.from(t).select("id")).data).toEqual([]);
    }
  });
  it("refuses user B's approve_target_proposal against user A's id", async () => {
    const { data, error } = await users.b.client.rpc("approve_target_proposal",
      { p_user_id: users.a.userId, p_proposal_id: "00000000-0000-0000-0000-000000000001" });
    expect(error ?? data).not.toEqual({ status: "approved" });
  });
  it("round-trips a percent profile server-side (criteria 10 and 11)", async () => {
    const t = (await auth({ mode: "percent", effectiveFrom: "2026-09-14", kcalTrain: 2200, kcalRest: 1750,
      percent: { proteinPct: 31, fatPct: 30, carbPct: 39 } })).resolved.training;
    expect(Math.abs(4 * t.protein + 9 * t.fat + 4 * t.carbs - t.kcal)).toBeLessThanOrEqual(10);
    await expect(auth({ mode: "percent", effectiveFrom: "2026-09-15", kcalTrain: 2200, kcalRest: 1750,
      percent: { proteinPct: 40, fatPct: 20, carbPct: 40 } })).rejects.toBeInstanceOf(FloorViolationError);
  });
  it("refuses numbers below the account's own floors and writes nothing (W060)", async () => {
    const write = (p: number, f: number) => auth({ mode: "grams", effectiveFrom: "2026-09-16", kcalTrain: 2200, kcalRest: 1750,
      grams: { proteinG: p, fatG: f, carbG: Math.round((2200 - 4 * p - 9 * f) / 4) } });
    expect(await write(floors.proteinGMin + 20, 30).catch((e: unknown) => e))
      .toMatchObject({ status: 422, floor: "fat", minimum: floors.fatGMin });
    const protein = await write(90, floors.fatGMin + 10).catch((e: unknown) => e);
    expect(protein).toBeInstanceOf(TargetBelowFloorError);
    expect(protein).toMatchObject({ status: 422, floor: "protein", minimum: floors.proteinGMin });
    expect([floors.proteinGMin > 90, await rowsOn("2026-09-16")]).toEqual([true, []]);
  });
  it("refuses typed grams whose calories do not add up, instead of rewriting the carbs (spec 1.4)", async () => {
    expect(await auth({ mode: "grams", effectiveFrom: "2026-09-17", kcalTrain: 2000, kcalRest: 1800,
      grams: { proteinG: 150, fatG: 80, carbG: 200 } }).catch((e: unknown) => e))
      .toMatchObject({ status: 422, code: "kcal_mismatch" });
    expect(await rowsOn("2026-09-17")).toEqual([]);
  });
});
