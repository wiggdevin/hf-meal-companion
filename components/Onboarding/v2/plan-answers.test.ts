// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { defaultSettings } from "@/lib/store";
import { SAFETY_CONDITION_TEXT } from "@/lib/profile/rate-eligibility";
import { emptyFacts } from "../facts";
import { backTarget } from "./beat-history";
import { onboardingTargetRequestKey } from "./draft-store";
import { applyFactsToSettings, buildOnboardingStateFromFacts, knownPreferenceFlags } from "./facts-bridge";
import {
  activityFor, clock12, eligibilityFor, emptyPlanAnswers, isMinor, paceBeatNeeded, planCardNotes,
  safetyAnswersFrom, type PlanAnswers, type SafetyRound,
} from "./plan-answers";
import { mergeEligibility, readStoredEligibility } from "./stored-eligibility";
import { ACCOUNT_A, EMPTY_RULES } from "@/tests/helpers/coloc/components/Onboarding/_test-helpers";

const none: SafetyRound = { picks: [], pregnancy: null, medicines: [], conditionText: "" };
const ORDER = ["opener", "facts", "week", "safety", "pace", "day", "minor"] as const;
type Beat = (typeof ORDER)[number];
const maleBody = { sex: "male" as const, birthYear: 1990, heightCm: 180, weightKg: 80 };

describe("onboarding v2 pure logic & stored holds", () => {
  it("covers activityFor, safetyAnswersFrom, eligibilityFor, isMinor, paceBeatNeeded, clock12, and planCardNotes", () => {
    const week = { trainingWeekdays: [1, 3, 5], noWorkouts: false, dailyMovement: "mostly_sitting" as const,
      activityOverride: null, skipped: false };
    expect([activityFor(null), activityFor(week), activityFor({ ...week, activityOverride: "moderate" }),
      activityFor({ ...week, noWorkouts: true })]).toEqual(["sedentary", "light", "moderate", "sedentary"]);
    expect(safetyAnswersFrom(none)).toEqual({ pregnancy: null, clinicianDiet: false, conditionText: null });
    expect([safetyAnswersFrom({ ...none, picks: ["pregnancy"], pregnancy: "pregnant" }).pregnancy,
      safetyAnswersFrom({ ...none, picks: [], pregnancy: "pregnant" }).pregnancy,
      safetyAnswersFrom({ ...none, picks: ["condition"], conditionText: "  kidney disease " }).conditionText])
      .toEqual(["pregnant", null, "kidney disease"]);
    const holdsFor = (r: SafetyRound) => eligibilityFor({ ...emptyPlanAnswers(), safety: r } as PlanAnswers).holds;
    expect([holdsFor({ ...none, picks: ["pregnancy"], pregnancy: "pregnant" }),
      holdsFor({ ...none, picks: ["pregnancy"], pregnancy: "breastfeeding" }),
      holdsFor({ ...none, picks: ["pregnancy"], pregnancy: "trying_to_conceive" }),
      holdsFor({ ...none, picks: ["condition"], conditionText: "CKD stage 3" }),
      holdsFor({ ...none, picks: ["clinician_diet"] })])
      .toEqual([["pregnancy"], ["breastfeeding"], [], ["kidney"], ["clinician_diet"]]);
    expect([isMinor(2010, "2026-10-08"), isMinor(2008, "2026-10-08"), isMinor(undefined, "2026-10-08")]).toEqual([true, false, false]);
    expect([paceBeatNeeded(null), paceBeatNeeded({ kind: "held", goal: "lose_fat" }), paceBeatNeeded({ kind: "none", goal: "maintain" }),
      paceBeatNeeded({ kind: "minimum", goal: "lose_fat", storeBp: -25, kcalMin: 1214, tdeeKcal: 1134 })])
      .toEqual([false, false, false, true]);
    expect(["08:00", "12:30", "18:30", "00:15"].map(clock12)).toEqual(["8:00 AM", "12:30 PM", "6:30 PM", "12:15 AM"]);
    const notes = planCardNotes({ goal: "lose_fat", answers: emptyPlanAnswers(), pace: null, mealCount: 3, firstMealTime: "08:00" });
    expect(notes.map((n) => n.id)).toEqual(["training", "activity", "meals", "first_meal"]);
    expect(notes.find((n) => n.id === "activity")?.text).toMatch(/Activity: Sedentary/);
    expect(notes.find((n) => n.id === "meals")?.text).toBe("3 meals a day, set from your calories.");
    expect(notes.find((n) => n.id === "first_meal")?.text).toBe("First meal at 8:00 AM.");
    const chosen: PlanAnswers = {
      week: { trainingWeekdays: [1], noWorkouts: false, dailyMovement: "feet_some", activityOverride: null, skipped: false },
      safety: { ...none, picks: ["pregnancy", "condition"], pregnancy: "pregnant", conditionText: "kidney" },
      paceBp: null, goalWeightLb: null, day: { mealsPerDay: 4, firstMealTime: "07:30", inUs: true },
    };
    expect(planCardNotes({ goal: "lose_fat", answers: chosen, pace: { kind: "held", goal: "lose_fat" },
      mealCount: 4, firstMealTime: "07:30" }).map((n) => n.id)).toEqual(["held", "pregnancy", "kidney"]);
    const insulin: PlanAnswers = { ...emptyPlanAnswers(), safety: { ...none, picks: ["medicine"], medicines: ["insulin"] } };
    expect(planCardNotes({ goal: "lose_fat", answers: insulin, pace: null, mealCount: 3, firstMealTime: "08:00" })
      .some((n) => n.id === "insulin")).toBe(true);
  });

  it("covers backTarget and facts bridge onto settings & OnboardingState", () => {
    expect(backTarget<Beat>(["opener", "facts", "week", "safety"], "day", ORDER))
      .toEqual({ target: "safety", rest: ["opener", "facts", "week"] });
    expect(backTarget<Beat>(["facts", "safety"], "day", ORDER)?.target).toBe("safety");
    expect(backTarget<Beat>(["facts", "minor", "day"], "day", ORDER, ["minor"])).toEqual({ target: "facts", rest: [] });
    expect([backTarget<Beat>([], "week", ORDER), backTarget<Beat>([], "opener", ORDER)]).toEqual([{ target: "facts", rest: [] }, null]);
    const base = { ...defaultSettings(), heightUnit: "cm" as const };
    expect(applyFactsToSettings(base, { ...emptyFacts(), goal: "recomp", heightCm: 170, weightKg: 68 }))
      .toMatchObject({ goal: "recomp", heightCm: 170, weightKg: 68, heightUnit: "cm", sex: base.sex });
    for (const sex of ["unspecified", "female"] as const) {
      expect(applyFactsToSettings(defaultSettings(), { ...emptyFacts(), sex }).sex).toBe(sex);
    }
    expect([knownPreferenceFlags(["vegan", "made_up_flag", "halal"]), knownPreferenceFlags(undefined)])
      .toEqual([["vegan", "halal"], []]);
    const s = applyFactsToSettings(defaultSettings(), { ...emptyFacts(), goal: "lose_fat", ...maleBody });
    expect(buildOnboardingStateFromFacts(s, { ...emptyFacts(), goal: "lose_fat", dietFlags: ["vegetarian", "not_a_real_flag"] }))
      .toMatchObject({ step: 5, flags: ["vegetarian"], goal: "lose_fat", goalRateBpWeek: null, activityLevel: "sedentary",
        body: { birthYear: "1990" } });
    expect(buildOnboardingStateFromFacts(s, { ...emptyFacts(), goal: "lose_fat" }, {
      goalRateBpWeek: -25, activityLevel: "light", trainingWeekdays: [5, 1, 3],
      mealsPerDay: 4, firstMealTime: "07:30", countryCode: "US",
    })).toMatchObject({ goalRateBpWeek: -25, activityLevel: "light", trainingWeekdays: [1, 3, 5],
      mealsPerDay: 4, firstMealTime: "07:30", countryCode: "US" });
    const unspec = applyFactsToSettings(defaultSettings(), { ...emptyFacts(), ...maleBody, sex: "unspecified" });
    expect(buildOnboardingStateFromFacts(unspec, { ...emptyFacts(), sex: "unspecified" }).body.sex).toBe("unspecified");
    const saved = { ...defaultSettings(), dietPrefs: { flags: ["vegan", "halal"] } };
    expect(buildOnboardingStateFromFacts(saved, { ...emptyFacts(), goal: "maintain" }).flags).toEqual(["vegan", "halal"]);
    expect(buildOnboardingStateFromFacts(saved, { ...emptyFacts(), dietFlags: ["halal"] }).flags).toEqual(["halal"]);
    // Rules saved by a first try must not make the second try a new target request.
    const halal = { ...emptyFacts(), dietFlags: ["halal"] };
    const [first, retry] = [s, { ...s, dietPrefs: { flags: ["halal"] } }].map((from) =>
      onboardingTargetRequestKey(buildOnboardingStateFromFacts(from, halal), none));
    expect(retry).toBe(first);
    // Nor may saved diet text: a request keyed before the field existed must keep its key.
    expect(onboardingTargetRequestKey(buildOnboardingStateFromFacts({ ...s, dietPrefs: { flags: [], text: "no olives" } }, halal), none))
      .not.toContain("savedText");
  });

  describe("stored pace holds", () => {
    beforeEach(() => { bindAccount(ACCOUNT_A); });
    afterEach(() => { unbindAccount(); });
    it("reads stored conditions, handles failed read, and names stored holds on plan card", async () => {
      const inst = vi.fn(async () => ({ instances: [], catalog: [], legacyProfileIds: [] }));
      const stored = await readStoredEligibility({
        constraints: vi.fn(async () => ({ profile: { ...EMPTY_RULES, conditions: [SAFETY_CONDITION_TEXT.pregnant] }, rev: 3 })),
        instances: inst,
      } as never);
      expect([stored?.holds, mergeEligibility({ holds: [], minor: false }, stored)])
        .toEqual([["pregnancy"], { holds: ["pregnancy"], minor: false }]);
      const missing = await readStoredEligibility({ constraints: vi.fn(async () => null), instances: inst } as never);
      expect([missing, mergeEligibility({ holds: ["kidney"], minor: false }, missing)])
        .toEqual([null, { holds: ["kidney"], minor: false }]);
      const notes = planCardNotes({ goal: "lose_fat", answers: emptyPlanAnswers(), pace: { kind: "held", goal: "lose_fat" },
        mealCount: 3, firstMealTime: "08:00", eligibility: { holds: ["kidney"], minor: false } });
      expect(notes.map((n) => n.id)).toEqual(expect.arrayContaining(["held", "kidney"]));
    });
  });
});
