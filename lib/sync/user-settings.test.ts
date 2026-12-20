import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { saveOnboardingSettings } from "../profile/onboarding-client";
import { defaultSettings } from "../store";
import { saveBodyProfile } from "../body-profile-client";
import { allOps } from "./idb";
import { settingsProfileFromRow, settingsProfileToRow, withBodyFatProvenance } from "./user-settings";
import type { AccountHandle } from "@/lib/device/account";
import { freshAccount, uid } from "@/tests/helpers/coloc-sync-harness";

let h: AccountHandle;
const FIELDS: [string, string, unknown][] = [
  ["heightCm", "height_cm", 165], ["heightUnit", "height_unit", "cm"], ["weightUnit", "weight_unit", "kg"],
  ["birthYear", "birth_year", 1996], ["sex", "sex", "female"], ["bodyFatPct", "body_fat_pct", 19.5],
  ["bodyFatSource", "body_fat_source", "inbody"], ["bodyFatMeasuredOn", "body_fat_measured_on", "2026-09-01"],
  ["weightKg", "weight_kg", 57.6], ["activityLevel", "activity_level", "moderate"], ["goal", "goal", "lose_fat"],
  ["goalRateBpWeek", "goal_rate_bp_week", -50], ["mealsPerDay", "meals_per_day", null],
  ["trainingWeekdays", "training_weekdays", [1, 3, 4, 5]], ["onboardedAt", "onboarded_at", "2026-09-19T18:00:00.000Z"],
  ["dietPrefs", "diet_prefs", { flags: ["no_dairy", "low_fodmap"], text: "Keep fibre gentle" }],
];
const APP = Object.fromEntries(FIELDS.map(([a, , v]) => [a, v])) as Partial<ReturnType<typeof defaultSettings>>;
const ROW = Object.fromEntries(FIELDS.map(([, d, v]) => [d, v]));
beforeEach(async () => { h = await freshAccount(); });
describe("user_settings profile mapping", () => {
  it("round-trips meal count without creating one when missing", () => {
    expect([settingsProfileFromRow({ meals_per_day: 6 }).mealsPerDay,
      settingsProfileToRow({ mealsPerDay: 2 }).meals_per_day, settingsProfileFromRow({}).mealsPerDay]).toEqual([6, 2, null]);
  });
  it("round-trips profile and target fields between app and db names", () => {
    const row = settingsProfileToRow({ ...defaultSettings(), ...APP });
    expect([row, settingsProfileFromRow(row)]).toEqual([ROW, { ...APP, mascot: "sprout" }]);
  });
  it("never sends a scan date the database cannot cast", () => {
    for (const bodyFatMeasuredOn of ["2026-02-30", "last spring", "2026-9-1"]) {
      expect(settingsProfileToRow({ ...defaultSettings(), bodyFatPct: 25, bodyFatSource: "dexa", bodyFatMeasuredOn })
        .body_fat_measured_on).toBeNull();
    }
  });
  it("reads an unknown source or malformed scan date as unverified", () => {
    expect(settingsProfileFromRow({ body_fat_pct: 25, body_fat_source: "guess" as never,
      body_fat_measured_on: "last spring" })).toMatchObject({ bodyFatPct: 25, bodyFatSource: null, bodyFatMeasuredOn: null });
  });
  it("maps omitted nullable columns to null", () => {
    expect(settingsProfileFromRow({})).toEqual({ ...Object.fromEntries(FIELDS.map(([a]) => [a, null])),
      heightUnit: "ft_in", weightUnit: "lb", mascot: "sprout" });
  });
  it("preserves omitted, null, and valued activity-prompt dismissals", () => {
    const ts = "2026-10-20T18:00:00.000Z";
    expect(settingsProfileFromRow({})).not.toHaveProperty("activityPromptDismissedUntil");
    expect(settingsProfileToRow({})).not.toHaveProperty("activity_prompt_dismissed_until");
    for (const v of [null, ts]) {
      expect(settingsProfileFromRow({ activity_prompt_dismissed_until: v })).toHaveProperty("activityPromptDismissedUntil", v);
      expect(settingsProfileToRow({ activityPromptDismissedUntil: v })).toHaveProperty("activity_prompt_dismissed_until", v);
    }
  });
  it("tolerates diet preferences without a flags array", () => {
    expect(settingsProfileFromRow({ diet_prefs: { text: "Keep fibre gentle" } as never }).dietPrefs)
      .toEqual({ flags: [], text: "Keep fibre gentle" });
  });
  it("enqueues all profile fields under user_settings column names", async () => {
    const writeTargets = vi.fn(async () => ({ id: uid(1), revision: 1, source: "derived" as const,
      effectiveFrom: "2026-09-19", training: { kcal: 2200, protein: 120, carbs: 250, fat: 80 },
      rest: { kcal: 1800, protein: 120, carbs: 150, fat: 80 }, pins: { trainingKcal: null, restKcal: null, proteinG: null },
      inputs: { effectiveDate: "2026-09-19", weightKg: 57.6, weightSource: "onboarding" as const, trainingWeekdays: [1, 3, 4, 5],
        activity: "moderate" as const, goal: "recomp" as const, goalRateBpWeek: 0, formulaName: "profile-energy-v1" } }));
    const dietPrefs = { flags: ["no_dairy"], text: "Keep fibre gentle" };
    await saveOnboardingSettings({ ...defaultSettings(), ...APP, goal: "recomp", dietPrefs }, "complete", [], writeTargets);
    expect((await allOps(h))[0].payload).toMatchObject({ height_cm: 165, birth_year: 1996, sex: "female", body_fat_pct: 19.5,
      weight_kg: 57.6, activity_level: "moderate", goal: "recomp", training_weekdays: [1, 3, 4, 5],
      diet_prefs: dietPrefs, onboarded_at: APP.onboardedAt });
  });
});
describe("withBodyFatProvenance and real outbox", () => {
  const s = { body_fat_pct: 28, body_fat_source: "dexa", body_fat_measured_on: "2026-09-01" };
  const clr = { body_fat_source: null, body_fat_measured_on: null };
  it.each([
    ["clears source and date on value change", { ...s, body_fat_pct: 30 }, { body_fat_pct: 30, ...clr }],
    ["keeps source and date set with new value", { body_fat_pct: 30, body_fat_source: "inbody", body_fat_measured_on: "2026-09-20" },
      { body_fat_pct: 30, body_fat_source: "inbody", body_fat_measured_on: "2026-09-20" }],
    ["keeps provenance when value unchanged", { ...s, height_cm: 170 }, { ...s, height_cm: 170 }],
    ["clears provenance when value cleared", { ...s, body_fat_pct: null }, { body_fat_pct: null, ...clr }],
    ["treats omitted source/date as unchanged", { body_fat_pct: 30 }, { body_fat_pct: 30, ...clr }],
    ["leaves write without body_fat_pct alone", { height_cm: 170 }, { height_cm: 170 }],
  ])("%s", (_n, next, exp) => expect(withBodyFatProvenance(s, next)).toEqual(exp));
  const base = { body_fat_pct: 24, body_fat_source: "dexa" as const, body_fat_measured_on: "2026-09-01" };
  it("clears a scan label the new value does not carry", async () => {
    await saveBodyProfile(base); await saveBodyProfile({ body_fat_pct: 30 });
    expect((await allOps(h)).at(-1)?.payload).toMatchObject({ body_fat_pct: 30, ...clr });
  });
  it("keeps the label when only another column changes", async () => {
    await saveBodyProfile(base); await saveBodyProfile({ height_cm: 170 });
    expect((await allOps(h)).at(-1)?.payload).toMatchObject(base);
  });
});
