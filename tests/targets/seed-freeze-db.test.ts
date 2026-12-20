// TDEE step E1: frozen formula seed survives derive, approval, restore and manual pin [needs branch].
import { beforeAll, describe, expect, it } from "vitest";
import { createTestUsers, HAS_BRANCH, resetUser } from "@/tests/helpers/supabase";
import { authorTargets, restoreTargetRevision, writeDerivedTargets } from "@/lib/server/targets";
import { decideProposal } from "@/lib/server/proposals";
import { seedFor } from "@/lib/server/profile-tdee";
import { proposalBase } from "@/tests/helpers/proposal-base";
import { completeSettings } from "./_harness";

const run = HAS_BRANCH ? describe : describe.skip;
const PERSONA = completeSettings({ birthYear: 1968, heightCm: 170, weightKg: 72.6, goalRateBpWeek: 0 });
const SEED = { initial_tdee_kcal: 1873, bmr_kcal: 1338, bmr_method: "mifflin",
  activity_model_version: "activity-2026-09-22", derivation_version: "derive-2026-10-04" };
const COLS = Object.keys(SEED).join(", ");

run("frozen target seed on a real database (step E1)", () => {
  let users: Awaited<ReturnType<typeof createTestUsers>>;
  let firstId = "";
  beforeAll(async () => { users = await createTestUsers(); await resetUser(users.a.userId); });

  it("writes the seed on a derived revision and the engine reads it from there", async () => {
    const rev = await writeDerivedTargets(users.a.client, users.a.userId,
      { settings: PERSONA, latestWeighInKg: null, today: "2026-09-01", trainingWeekdays: [1, 3, 5] });
    firstId = rev.id as string;
    expect(rev.seed).toEqual({ initialTdeeKcal: 1873, bmrKcal: 1338, bmrMethod: "mifflin",
      activityModelVersion: "activity-2026-09-22", derivationVersion: "derive-2026-10-04" });
    expect((await users.admin.from("user_settings").upsert({ user_id: users.a.userId, first_opened_at: "2026-09-01T00:00:00Z",
      sex: "female", birth_year: 1968, height_cm: 170, weight_kg: 70, activity_level: "very_active", goal: "recomp" })).error)
      .toBeNull();
    expect(await seedFor(users.admin, users.a.userId, "2026-09-02")).toEqual({ tdeeKcal: 1873, bmrKcal: 1338, source: "revision" });
  });
  it("carries the seed forward through a proposal approval", async () => {
    const { data } = await users.admin.from("target_proposals").insert({ user_id: users.a.userId, week_start: "2026-09-07",
      status: "pending", proposed: { kcalTrain: 2000, kcalRest: 1850, proteinG: 145, fatG: 55, carbG: 230, deltaKcalTrain: 40,
        deltaKcalRest: 40, raisedToFloor: false }, base_target_profile_id: await proposalBase(users.admin, users.a.userId) })
      .select("id").single();
    await decideProposal(users.a.client, users.a.userId, data?.id as string, { decision: "approve", expectedStatus: "pending" });
    const app = await users.admin.from("target_profiles").select(COLS)
      .eq("user_id", users.a.userId).eq("authored_by", "engine_proposal").single();
    expect([app.error, app.data]).toEqual([null, SEED]);
  });
  it("keeps the seed through restore and a manual pin", async () => {
    expect((await restoreTargetRevision(users.a.client, users.a.userId, firstId, "2026-09-20")).seed?.initialTdeeKcal).toBe(1873);
    await authorTargets(users.a.client, users.a.userId, { mode: "grams", effectiveFrom: "2026-09-21",
      kcalTrain: 2000, kcalRest: 1800, grams: { proteinG: 145, fatG: 60, carbG: 220 } });
    expect((await users.admin.from("target_profiles").select(COLS).eq("user_id", users.a.userId)
      .eq("effective_from", "2026-09-21").single()).data).toEqual(SEED);
  });
  it("falls back to the live profile for a revision written before E1", async () => {
    expect((await users.admin.from("target_profiles").update({ initial_tdee_kcal: null })
      .eq("user_id", users.a.userId)).error).toBeNull();
    const seed = await seedFor(users.admin, users.a.userId, "2026-09-22");
    expect([seed?.source, seed?.tdeeKcal !== 1873]).toEqual(["live_profile", true]);
  });
});
