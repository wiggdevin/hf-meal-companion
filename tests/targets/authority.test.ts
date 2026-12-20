import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildDayContext } from "@/lib/server/day-context";
import { deriveTargetRevision as dtr } from "@/lib/profile/derive";
import { restoreTargetRevision, targetRevisionFromProfile as parse, writeDerivedTargets } from "@/lib/server/targets";
import { defaultSettings } from "@/lib/store";
import { persistDerivedTargetRevision, restoreTargetRevisionOnline, settingsWithTargetRevision as swtr } from "@/lib/targets/client";
import { NO_HOLDS } from "@/lib/profile/rate-eligibility";
import { applyDerivedProfile, resolveTargets } from "@/lib/targets";
import { resetTestAccount } from "@/tests/helpers/account";
import { adminFake } from "@/tests/helpers/admin-fake";
import { baseProfile, completeSettings, REV_1, REV_2, sentRow, tableClient, WEEKDAYS } from "./_harness";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/admin", async () => (await import("@/tests/helpers/admin-fake")).adminModule);

const asAdmin = <T>(c: T): never => { adminFake.client = c; return c as never; };
const DAY = "2026-09-19";
const REV = baseProfile({ effective_from: DAY, kcal_train: 2200, kcal_rest: 1800, fat_g: 80, carb_g: 250,
  protein_g_min: 120, fat_g_min: 50, input_weight_kg: 59.25, input_training_weekdays: WEEKDAYS,
  training_macros: { kcal: 2200, protein: 120, carbs: 250, fat: 80 },
  rest_macros: { kcal: 1800, protein: 120, carbs: 150, fat: 80 } });
const dIn = (over = {}) => ({ settings: completeSettings(), latestWeighInKg: 59.25 as number | null,
  today: DAY, trainingWeekdays: WEEKDAYS, ...over });
const fetchOk = () => {
  const revision = parse(REV)!;
  return { revision, fetchImpl: vi.fn<typeof fetch>(async () => Response.json({ id: revision.id, mode: "grams",
    raisedToFloor: false, resolved: { training: revision.training, rest: revision.rest }, revision })) };
};
const SEEDED = { ...REV, initial_tdee_kcal: 1873, bmr_kcal: 1338, bmr_method: "mifflin" as const,
  activity_model_version: "activity-2026-09-22", derivation_version: "derive-2026-10-04" };

beforeEach(async () => { await resetTestAccount(); });

describe("the target authority revision", () => {
  it("records explicit date, provenance, weekdays, inputs, cleared pins and confirmed rate", () => {
    const rev = dtr(dIn());
    expect(rev).toMatchObject({ source: "derived", revision: 1, effectiveFrom: DAY,
      pins: { trainingKcal: null, restKcal: null, proteinG: null },
      inputs: { effectiveDate: DAY, weightKg: 59.25, weightSource: "weigh-in", trainingWeekdays: WEEKDAYS,
        activity: "moderate", goal: "recomp", goalRateBpWeek: 0, formulaName: "profile-energy-v1" },
      floors: { kcalMin: 1326, kcalMinSource: "macro_minimum", proteinGMin: 119, fatGMin: 50, carbGMin: 100 } });
    const cut = dtr(dIn({ settings: completeSettings({ goal: "lose_fat", goalRateBpWeek: -25 }) }));
    const maint = dtr(dIn({ settings: completeSettings({ goal: "lose_fat" }) }));
    expect([rev.training.protein, rev.rest.protein, cut.inputs.goalRateBpWeek, maint.inputs.goalRateBpWeek,
      cut.training.kcal < maint.training.kcal]).toEqual([119, 119, -25, 0, true]);
  });
  it("uses cached revision byte-for-byte, clears null pins, rejects incomplete profile, delegates apply", () => {
    const c = dtr(dIn({ settings: completeSettings({ trainingKcal: 2300, proteinG: 140 }),
      latestWeighInKg: null, source: "manual" as const }));
    const s = completeSettings({ trainingKcal: c.pins.trainingKcal, restKcal: c.pins.restKcal,
      proteinG: c.pins.proteinG, activeTargetProfile: c });
    expect([resolveTargets("training-10", s)?.macros, resolveTargets("rest", s)?.macros]).toEqual([c.training, c.rest]);
    const cleared = dtr(dIn({ settings: { ...completeSettings({ trainingKcal: 2300, restKcal: 1900, proteinG: 140 }),
      trainingKcal: null, restKcal: null, proteinG: null }, latestWeighInKg: null, source: "manual" as const }));
    expect([cleared.pins, cleared.training.protein === 140, resolveTargets("training-10", defaultSettings())])
      .toEqual([{ trainingKcal: null, restKcal: null, proteinG: null }, false, null]);
    const base = completeSettings();
    const applied = applyDerivedProfile(base, new Date(`${DAY}T12:00:00.000Z`), 59.25, WEEKDAYS);
    const { revision: _rev, id: _id, ...cand } = dtr(dIn({ settings: base }));
    expect([applied.activeTargetProfile, resolveTargets("training-10", applied)]).toEqual([cand, null]);
  });
  it("gives phone and server day context the same authoritative targets", async () => {
    const phone = resolveTargets("rest", swtr(completeSettings(), parse(REV)!))?.macros;
    const { client } = tableClient({ days: [{ data: { date: DAY } }], settings: [], plan_days: [], foods: [], log_entries: [],
      user_settings: [{ height_cm: 165, birth_year: 1996, sex: "female", weight_kg: 60, activity_level: "moderate",
        goal: "recomp", training_weekdays: WEEKDAYS }], target_profiles: [REV] }, undefined, false);
    expect((await buildDayContext(client, REV.user_id, DAY, "America/Denver")).targets).toEqual(phone);
  });
  it("maps DB rows, legacy/stray minimum labels, frozen seed (all 5 cols only), and rates losslessly", () => {
    expect(parse(REV)).toEqual({ id: REV.id, revision: 4, source: "derived", effectiveFrom: DAY,
      training: REV.training_macros, rest: REV.rest_macros, pins: { trainingKcal: null, restKcal: null, proteinG: null },
      inputs: { effectiveDate: DAY, weightKg: 59.25, weightSource: "weigh-in", trainingWeekdays: WEEKDAYS,
        activity: "moderate", goal: "recomp", goalRateBpWeek: 0, formulaName: "profile-energy-v1" },
      floors: { kcalMin: 1200, kcalMinSource: "legacy_default", proteinGMin: 120, fatGMin: 50, carbGMin: 0 }, seed: null });
    expect(parse({ ...REV, kcal_min_source: "account_minimum" } as never)?.floors?.kcalMinSource).toBe("legacy_default");
    expect(parse(SEEDED)?.seed).toEqual({ initialTdeeKcal: 1873, bmrKcal: 1338, bmrMethod: "mifflin",
      activityModelVersion: "activity-2026-09-22", derivationVersion: "derive-2026-10-04" });
    expect([parse({ ...SEEDED, bmr_method: null })?.seed, parse({ ...SEEDED, initial_tdee_kcal: null })?.seed]).toEqual([null, null]);
    const rated = parse({ ...REV, goal_rate_bp_week: -50, input_goal: "lose_fat", kcal_min_source: "macro_minimum" });
    expect([rated?.inputs.goalRateBpWeek, rated?.floors?.kcalMinSource]).toEqual([-50, "macro_minimum"]);
  });
  it("does not let a backdated revision replace a later effective cache", () => {
    const s = swtr(completeSettings(), parse({ ...REV, id: REV_2, rev: 5, effective_from: "2026-09-20" })!, "2026-10-05");
    const back = parse(REV)!;
    const next = swtr(s, back, "2026-10-05");
    expect([next.activeTargetProfile, next.targetHistory?.map((r) => r.effectiveFrom), swtr(next, back, "2026-10-05")])
      .toEqual([s.activeTargetProfile, [DAY, "2026-09-20"], next]);
  });
  it("persists via write_target_revision_checked without minima, and restores prior rows via the same RPC", async () => {
    const rpc = vi.fn(async () => ({ data: REV, error: null }));
    const res = await writeDerivedTargets(asAdmin({ rpc }), REV.user_id, dIn({ source: "derived" as const, eligibility: NO_HOLDS }));
    expect(rpc).toHaveBeenCalledWith("write_target_revision_checked", { p_user_id: REV.user_id, p_row: expect.objectContaining({
      target_source: "derived", effective_from: DAY, input_weight_kg: 59.25, input_weight_source: "weigh-in",
      training_macros: expect.any(Object), rest_macros: expect.any(Object), goal_rate_bp_week: 0,
      floor_profile: expect.objectContaining({ sex: "female", goal: expect.any(String) }) }) });
    const maleRpc = vi.fn(async () => ({ data: { ...REV, input_weight_source: "onboarding", input_weight_kg: 80 }, error: null }));
    await writeDerivedTargets(asAdmin({ rpc: maleRpc }), REV.user_id, dIn({
      settings: completeSettings({ sex: "male", weightKg: 80, goal: "lose_fat", goalRateBpWeek: -50 }),
      latestWeighInKg: null, source: "derived" as const, eligibility: NO_HOLDS }));
    const sent = sentRow(maleRpc);
    expect([res.revision, sent.goal_rate_bp_week]).toEqual([4, -50]);
    for (const k of ["kcal_min", "protein_g_min", "fat_g_min", "carb_g_min", "kcal_min_source"]) expect(sent).not.toHaveProperty(k);
    const prior = { ...REV, goal_rate_bp_week: -50, input_goal: "lose_fat" as const, kcal_min_source: "macro_minimum" as const };
    const rRpc = vi.fn(async () => ({ data: { ...prior, id: REV_2, rev: 5 }, error: null }));
    const restored = await restoreTargetRevision(tableClient({ target_profiles: [prior] }, rRpc, false).client,
      REV.user_id, REV_1, "2026-09-20");
    expect(rRpc).toHaveBeenCalledWith("write_target_revision_checked", expect.objectContaining({ p_user_id: REV.user_id,
      p_row: expect.objectContaining({ target_source: "derived", training_macros: REV.training_macros,
        pin_training_kcal: null, goal_rate_bp_week: -50 }) }));
    expect(restored).toMatchObject({ revision: 5, training: REV.training_macros, inputs: { goalRateBpWeek: -50 } });
  });
  it("uses /api/targets for both derive (mirroring macros/pins) and restore", async () => {
    const { revision, fetchImpl } = fetchOk();
    const base = completeSettings();
    const cached = swtr(base, await persistDerivedTargetRevision(dIn({ settings: base, source: "derived" as const }), fetchImpl));
    expect(fetchImpl).toHaveBeenCalledWith("/api/targets",
      expect.objectContaining({ method: "POST", body: expect.stringContaining('"operation":"derive"') }));
    expect(JSON.parse(String(fetchImpl.mock.calls[0][1]?.body)))
      .toMatchObject({ settings: { trainingKcal: null, restKcal: null, proteinG: null } });
    expect([cached.activeTargetProfile, cached.trainingKcal, cached.restKcal, cached.proteinG]).toEqual([revision, null, null, null]);
    const rf = fetchOk().fetchImpl;
    await restoreTargetRevisionOnline(REV_1, "2026-09-20", rf);
    expect(JSON.parse(String(rf.mock.calls[0][1]?.body))).toEqual({ operation: "restore", revisionId: REV_1,
      effectiveFrom: "2026-09-20" });
  });
});
