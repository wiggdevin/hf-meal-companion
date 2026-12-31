import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetTestAccount } from "@/tests/helpers/account";
import OnboardingFlow, { isBodyStepComplete, isNextDisabled, OnboardingNotice } from "@/components/Onboarding/OnboardingFlow";
import {
  ActivityStep, BodyStep, GoalStep, PlanStep, PREFERENCE_POLICY_COPY, PreferencesStep, toggleCookingEffort,
} from "@/components/Onboarding/OnboardingSteps";
import FoodsStep from "@/components/Onboarding/FoodsStep";
import { saveConstraints as putConstraints } from "@/lib/constraints-client";
import { defaultSettings } from "@/lib/store";
import type { Settings } from "@/lib/types";
import { deriveTargets, energyProfileFrom } from "@/lib/profile/energy";
import {
  advisoryFlags, buildCompletedSettings, buildSkippedSettings, constraintPatchForFlags,
  createOnboardingState, enforcedFlags, missingProfileFields, onboardingReducer, type OnboardingState,
  type PreferenceFlag,
} from "@/lib/profile/onboarding-state";
import {
  CONSTRAINT_SAVE_WARNING, CONSTRAINTS_UNAVAILABLE, persistCompletedOnboarding, persistSkippedOnboarding, planWeighInKg,
} from "@/lib/profile/onboarding-client";
import {
  classifyDietaryPreferences, createPreferenceClassifier, suggestedPreferenceFlags, type PrefsResponse,
} from "@/lib/profile/prefs-client";
import { EMPTY_PROFILE, FULL_PROFILE, completeState, expectContains, makePersistence, makeState } from "./_helpers";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));

const NOW = new Date(2026, 8, 19, 9, 30);
afterEach(() => { vi.useRealTimers(); });
const PINS_BASE = () => ({ ...defaultSettings(), trainingKcal: 2400, restKcal: 1900, proteinG: 140 });
const SHELLFISH_PROFILE = { ...FULL_PROFILE, avoid_allergens: [...FULL_PROFILE.avoid_allergens, "shellfish"] };
const html = <P extends object>(C: ComponentType<P>, props: P) => renderToStaticMarkup(createElement(C, props));
const btnAttrs = (markup: string, label: string) =>
  new RegExp(`<button([^>]*)><span class="btn-stack"><span class="btn-label">${label}</span>`).exec(markup)?.[1] ?? "";
const makeSkipDeps = (loaded: { profile: typeof EMPTY_PROFILE; rev: number } | null = { profile: EMPTY_PROFILE, rev: 0 }) => ({
  saveLocal: vi.fn(), saveSynced: vi.fn(async () => undefined), loadConstraints: vi.fn(async () => loaded),
  saveConstraints: vi.fn(async () => ({ status: "ok" as const, profile: EMPTY_PROFILE, rev: 1 })), openFoodWorld: vi.fn(async () => {}),
});

beforeEach(async () => { await resetTestAccount(); });

describe("onboarding completion", () => {
  it("explains empty Foods rules, persists 2-meal layout, and defaults/reopens units in ft/in & lb", () => {
    expectContains(html(FoodsStep, { choices: [], marks: {}, onMark: () => {} }),
      ["Your current food rules leave 0 starter proteins", "Go Back to Dietary preferences", "Skip for now"]);
    const chosen = onboardingReducer(completeState(), { type: "set_meals_per_day", value: 2 });
    expect(buildCompletedSettings(defaultSettings(), chosen, NOW).mealsPerDay).toBe(2);
    expect(onboardingReducer(chosen, { type: "set_meals_per_day", value: 1 })).toBe(chosen);
    expect(onboardingReducer(chosen, { type: "set_meals_per_day", value: 7 })).toBe(chosen);
    expect(createOnboardingState(defaultSettings())).toMatchObject({ heightUnit: "ft_in", weightUnit: "lb", weight: "" });
    expect(createOnboardingState({ ...defaultSettings(), heightCm: 165.1, weightKg: 60 }))
      .toMatchObject({ heightUnit: "ft_in", weightUnit: "lb", weight: "132.3", body: { heightCm: "165.1" } });
  });

  it("writes the required profile, derived targets, onboarding stamp, constraints, and one weigh-in", async () => {
    const state = completeState();
    const base = defaultSettings();
    // The typed weight is logged as today's weigh-in, so the plan is made from that weigh-in.
    const settings = buildCompletedSettings(base, state, NOW, undefined, planWeighInKg(base, state, "2026-09-19", false));
    const deps = makePersistence({
      loadConstraints: vi.fn(async () => ({ rev: 4, profile: FULL_PROFILE })),
      saveConstraints: vi.fn((patch, rev) => putConstraints(patch, rev, {
        fetchImpl: vi.fn(async () => Response.json({ profile: SHELLFISH_PROFILE, rev: 5 })),
      })),
    });
    const result = await persistCompletedOnboarding(base, state, NOW, deps);
    expect(settings).toMatchObject({
      sex: "female", birthYear: 1996, heightCm: 165, weightKg: 60, activityLevel: "moderate", goal: "recomp",
      bodyFatPct: 19.5, trainingWeekdays: [],
      dietPrefs: { text: "Vegetarian and no shellfish", flags: ["vegetarian", "no_shellfish"] }, onboardedAt: NOW.toISOString(),
    });
    expect(settings.activeTargetProfile?.training).toEqual(settings.activeTargetProfile?.rest);
    expect(settings.activeTargetProfile?.training.protein)
      .toBe(deriveTargets(energyProfileFrom(settings), NOW, 0).rest.protein);
    expect(deps.saveLocal).toHaveBeenCalledOnce();
    expect(deps.saveLocal).toHaveBeenCalledWith(settings);
    expect(deps.saveSynced).toHaveBeenCalledWith(settings, "complete", []);
    expect(deps.saveWeighIn).toHaveBeenCalledOnce();
    expect(deps.saveWeighIn).toHaveBeenCalledWith("2026-09-19", expect.closeTo(132.277, 3));
    expect(deps.saveConstraints).toHaveBeenCalledWith({
      baseRev: 4, avoidAllergens: ["gluten", "dairy", "apple", "shellfish"], dietChoices: { on: ["no_shellfish"], off: [] },
    }, 4);
    expect(result).toEqual({ settings, constraintsSaved: true });
  });

  it("handles skip purity, synced empty row, failure guard, first-skip world open, and changed plan pin", async () => {
    const activeTargetProfile = {
      training: { kcal: 2200, protein: 120, carbs: 230, fat: 89 },
      rest: { kcal: 1800, protein: 120, carbs: 140, fat: 84 },
    };
    const base = { ...defaultSettings(), sex: "male" as const, heightCm: 180, trainingKcal: 2300, activeTargetProfile };
    const skipped = buildSkippedSettings(base, NOW);
    expect(skipped).toEqual({ ...base, onboardedAt: NOW.toISOString() });
    expect(skipped.activeTargetProfile).toBe(activeTargetProfile);

    const deps = makeSkipDeps();
    const saved = await persistSkippedOnboarding({ ...defaultSettings(), heightCm: 165, activeTargetProfile }, NOW, deps);
    expect(deps.saveConstraints).toHaveBeenCalledWith({ baseRev: 0 }, 0);
    expect(deps.saveLocal).toHaveBeenCalledWith(saved);
    expect(deps.saveSynced).toHaveBeenCalledWith(saved, "skip");
    expect(saved.heightCm).toBe(165);
    expect(saved.activeTargetProfile).toBe(activeTargetProfile);
    expect(deps.openFoodWorld).toHaveBeenCalledTimes(1);
    deps.openFoodWorld.mockClear();
    await persistSkippedOnboarding({ ...defaultSettings(), onboardedAt: "2026-09-18T00:00:00.000Z" }, NOW, deps);
    expect(deps.openFoodWorld).not.toHaveBeenCalled();

    const failDeps = makeSkipDeps(null);
    await expect(persistSkippedOnboarding(defaultSettings(), NOW, failDeps)).rejects.toThrow(CONSTRAINTS_UNAVAILABLE);
    expect(failDeps.saveSynced).not.toHaveBeenCalled();
    expect(failDeps.saveLocal).not.toHaveBeenCalled();

    const pinDeps = makePersistence();
    const pinRes = await persistCompletedOnboarding(
      defaultSettings(), onboardingReducer(completeState(), { type: "edit_plan", field: "restKcal", value: 1900 }), NOW, pinDeps,
    );
    expect(pinRes.settings).toMatchObject({ restKcal: 1900, trainingKcal: null, proteinG: null });
    expect(pinDeps.saveSynced).toHaveBeenCalledWith(pinRes.settings, "complete", ["restKcal"]);
  });

  it("manages goal rates, legacy loss confirmation, plan limit copy, missing fields, and units", () => {
    let state = onboardingReducer(completeState(), { type: "set_goal", value: "lose_fat" });
    expect(state.goalRateBpWeek).toBe(-50);
    expect(html(GoalStep, { state, dispatch: () => {} })).toContain('aria-label="Goal rate"');
    state = onboardingReducer(state, { type: "set_goal_rate", value: -25 });
    state = onboardingReducer(state, { type: "set_goal", value: "lose_fat" });
    expect(state.goalRateBpWeek).toBe(-25);
    expect(buildCompletedSettings(defaultSettings(), state, NOW).goalRateBpWeek).toBe(-25);

    const limit = html(PlanStep, {
      state: onboardingReducer(state, { type: "set_goal_rate", value: -75 }), base: defaultSettings(), dispatch: () => {},
    });
    expectContains(limit, ["losing 0.75% of body weight a week", "exceeds the plan limit"]);
    expect(limit).not.toContain("goal offset");
    state = onboardingReducer(state, { type: "set_goal", value: "maintain" });
    expect(state.goalRateBpWeek).toBe(0);
    expect(html(GoalStep, { state, dispatch: () => {} })).not.toContain('aria-label="Goal rate"');

    const legacyLoss = createOnboardingState({
      ...defaultSettings(), sex: "female", birthYear: 1996, heightCm: 165, weightKg: 60,
      activityLevel: "moderate", goal: "lose_fat",
    });
    expect(legacyLoss.goalRateBpWeek).toBeNull();
    expect(missingProfileFields(legacyLoss)).toEqual(["goal rate"]);
    expect(createOnboardingState({ ...defaultSettings(), goal: "recomp" }).goalRateBpWeek).toBe(0);
    expect(missingProfileFields(createOnboardingState(defaultSettings())))
      .toEqual(["sex", "birth year", "height", "weight", "activity level", "goal"]);

    const lbState = makeState([{ type: "set_weight_unit", value: "lb" }, { type: "set_goal", value: "maintain" }]);
    expect(buildCompletedSettings(defaultSettings(), lbState, NOW).weightKg).toBeCloseTo(60, 3);
    const metric = completeState([{ type: "set_height_unit", value: "cm" }, { type: "set_weight_unit", value: "kg" }]);
    expect(buildCompletedSettings(defaultSettings(), metric, NOW)).toMatchObject({ heightUnit: "cm", weightUnit: "kg" });
  });

  it.each([
    ["same weight, already logged today", 60, null, true, false, false],
    ["same weight, no weigh-in today (first run)", 60, null, false, false, true],
    ["unchanged weight on onboarded account", 60, "2026-09-01T08:00:00.000Z", false, false, false],
    ["untouched non-integer weight on onboarded account", 70.1234, "2026-09-01T08:00:00.000Z", false, true, false],
    ["changed weight on onboarded account", 64, "2026-09-01T08:00:00.000Z", true, false, true],
    ["changed weight even when today already has one", 59, null, true, false, true],
  ] as const)("weigh-in rule: %s", async (_label, weightKg, onboardedAt, hasWeighIn, fromSeed, expectsCall) => {
    const base = {
      ...defaultSettings(), sex: "female" as const, birthYear: 1996, heightCm: 165, weightKg,
      activityLevel: "moderate" as const, goal: "recomp" as const, ...(onboardedAt ? { onboardedAt } : {}),
    };
    const state: OnboardingState = fromSeed ? createOnboardingState(base) : { ...completeState(), flags: ["halal"] };
    const deps = makePersistence({ hasWeighIn: () => hasWeighIn });
    await persistCompletedOnboarding(base, state, NOW, deps);
    if (expectsCall) expect(deps.saveWeighIn).toHaveBeenCalledOnce();
    else expect(deps.saveWeighIn).not.toHaveBeenCalled();
  });
});

describe("dietary preference constraint mapping & suggestions", () => {
  it("maps allergens, lists exact enforced flags, and writes facet-only or mixed rules", async () => {
    expect(constraintPatchForFlags(["no_shellfish"], FULL_PROFILE))
      .toEqual({ avoidAllergens: ["gluten", "dairy", "apple", "shellfish"] });
    expect(constraintPatchForFlags(["no_peanuts"], FULL_PROFILE))
      .toEqual({ avoidAllergens: ["gluten", "dairy", "apple", "peanut"] });
    expect(enforcedFlags()).toEqual([
      "vegetarian", "vegan", "pescatarian", "no_pork", "no_beef", "no_shellfish",
      "no_eggs", "no_soy", "no_peanuts", "low_fodmap", "halal", "kosher",
    ]);
    expect(advisoryFlags()).toEqual([]);
    expect(constraintPatchForFlags(["halal"], FULL_PROFILE)).toBeNull();

    const mixed = makePersistence({
      loadConstraints: vi.fn(async () => ({ profile: FULL_PROFILE, rev: 2 })),
      saveConstraints: vi.fn(async () => ({
        status: "ok" as const,
        profile: { ...FULL_PROFILE, avoid_allergens: [...FULL_PROFILE.avoid_allergens, "peanut"] }, rev: 3,
      })),
    });
    const res = await persistCompletedOnboarding(defaultSettings(), { ...completeState(), flags: ["halal", "no_peanuts"] }, NOW, mixed);
    expect(mixed.saveConstraints).toHaveBeenCalledOnce();
    expect(mixed.saveConstraints).toHaveBeenCalledWith({
      baseRev: 2, avoidAllergens: ["gluten", "dairy", "apple", "peanut"], dietChoices: { on: ["no_peanuts"], off: [] },
    }, 2);
    expect(res).toMatchObject({ constraintsSaved: true });
  });

  it.each(["halal", "vegetarian"] as const)("writes the row for %s without adding a rule to it", async (flag) => {
    const deps = makePersistence({
      loadConstraints: vi.fn(async () => ({ profile: EMPTY_PROFILE, rev: 0 })),
      saveConstraints: vi.fn(async () => ({ status: "ok" as const, profile: EMPTY_PROFILE, rev: 1 })),
    });
    const res = await persistCompletedOnboarding(defaultSettings(), { ...completeState(), flags: [flag] }, NOW, deps);
    expect(deps.saveLocal.mock.calls[0][0].dietPrefs?.flags).toEqual([flag]);
    expect(deps.saveConstraints).toHaveBeenCalledWith({ baseRev: 0 }, 0);
    expect(res).toMatchObject({ constraintsSaved: true });
    expect(res).not.toHaveProperty("error", CONSTRAINTS_UNAVAILABLE);
  });

  it("reading the preferences text never removes a rule the account already has", () => {
    const saved = (text: string, flags: PreferenceFlag[]) =>
      createOnboardingState({ ...defaultSettings(), dietPrefs: { text, flags } });
    const read = (state: OnboardingState, text: string, flags: PreferenceFlag[]) =>
      onboardingReducer(onboardingReducer(state, { type: "set_prefs_text", value: text }), { type: "merge_flags", flags });
    // Text left alone: the saved rules stay, and a rule the text names that was never read, as after a failed request, is still added.
    expect(read(saved("quick easy meals", ["no_beef", "halal"]), "quick easy meals", []).flags).toEqual(["no_beef", "halal"]);
    expect(read(saved("veggie", []), "veggie", ["vegetarian"]).flags).toEqual(["vegetarian"]);
    expect(read(saved("no eggs and peanuts", ["no_eggs"]), "no eggs and peanuts", ["no_eggs", "no_peanuts"]).flags)
      .toEqual(["no_eggs", "no_peanuts"]);
    // New text adds rules, and taking those words out again takes only that reading back.
    const added = read(saved("no pork", ["no_pork", "halal"]), "no pork, no eggs", ["no_pork", "no_eggs"]);
    expect(added.flags).toEqual(["no_pork", "no_eggs", "halal"]);
    expect(read(added, "no pork", ["no_pork"]).flags).toEqual(["no_pork", "halal"]);
    expect(read(saved("", ["kosher"]), "vegetarian", ["vegetarian"]).flags).toEqual(["vegetarian", "kosher"]);
    // A tap still removes a saved rule, and a later reading does not bring it back.
    const tapped = onboardingReducer(saved("no pork", ["no_pork", "halal"]), { type: "toggle_flag", flag: "halal" });
    expect(read(tapped, "no pork, quick", ["no_pork"]).flags).toEqual(["no_pork"]);
  });

  it("pre-ticks >= 0.8, keeps overrides sticky, discards stale Jev replies, and handles errors", async () => {
    expect(suggestedPreferenceFlags({ vegetarian: 0.8, vegan: 0.79, no_shellfish: 0.96 }))
      .toEqual(["vegetarian", "no_shellfish"]);
    let state = onboardingReducer(createOnboardingState(defaultSettings()), {
      type: "merge_flags", flags: suggestedPreferenceFlags({ vegetarian: 0.9, halal: 0.1 }),
    });
    expect(state.flags).toContain("vegetarian");
    state = onboardingReducer(state, { type: "toggle_flag", flag: "vegetarian" });
    state = onboardingReducer(state, {
      type: "merge_flags", flags: suggestedPreferenceFlags({ vegetarian: 0.95, halal: 0.1 }),
    });
    expect(state.flags).not.toContain("vegetarian");
    state = onboardingReducer(state, { type: "toggle_flag", flag: "halal" });
    state = onboardingReducer(state, {
      type: "merge_flags", flags: suggestedPreferenceFlags({ vegetarian: 0.95, halal: 0.1 }),
    });
    expect(state).toMatchObject({ flags: ["halal"], userOverrides: { vegetarian: false, halal: true } });

    const resolvers: ((v: PrefsResponse | null) => void)[] = [];
    const applied: string[][] = []; const busy: boolean[] = [];
    const race = createPreferenceClassifier((f) => applied.push(f), (b) => busy.push(b),
      () => new Promise<PrefsResponse | null>((r) => { resolvers.push(r); }));
    const older = race.run("vegetarian"); const newer = race.run("halal");
    resolvers[1]({ flags: { halal: 0.95 }, mentionsFoods: 0, jev: true }); await newer;
    resolvers[0]({ flags: { vegetarian: 0.95 }, mentionsFoods: 0, jev: true }); await older;
    expect({ applied, busy }).toEqual({ applied: [["halal"]], busy: [true, true, false] });
    expect([isNextDisabled(3, false, true, true), isNextDisabled(2, false, true, true)]).toEqual([true, false]);

    for (const [flags, classify] of [
      [["vegetarian", "halal"], async () => ({ flags: {}, mentionsFoods: 0, jev: false })],
      [["halal"], (t: string) => classifyDietaryPreferences(t, { fetchImpl: vi.fn(async () => { throw new Error("offline"); }) })],
    ] as const) {
      let cur: OnboardingState = { ...createOnboardingState(defaultSettings()), flags: [...flags], userOverrides: { halal: true } };
      const before = cur;
      await createPreferenceClassifier((f) => { cur = onboardingReducer(cur, { type: "merge_flags", flags: f }); }, vi.fn(), classify)
        .run("I love Italian food");
      expect(cur).toEqual(before);
    }
  });
});

describe("the five onboarding steps", () => {
  it("renders policy preferences without advisory group and confirms cooking suggestion explicitly", () => {
    const props = {
      state: createOnboardingState(defaultSettings()), dispatch: () => {}, onBlur: () => {},
      classifying: false, cookingEffortSuggestion: "minimal" as const,
    };
    const markup = html(PreferencesStep, { ...props, cookingEffort: null });
    const start = markup.indexOf("Foods to block");
    expect(start).toBeGreaterThanOrEqual(0);
    expect(markup).not.toContain("Preferences for coach suggestions");
    expectContains(markup.slice(start), [
      "Vegetarian", "Vegan", "Pescatarian", "No pork", "No beef", "No shellfish",
      "No eggs", "No soy", "No peanuts", "Low FODMAP", "Halal", "Kosher",
    ]);
    expectContains(markup, [PREFERENCE_POLICY_COPY, "Minimal cooking · Suggested"]);
    expect(markup).toMatch(/aria-pressed="false"[^>]*>Minimal cooking · Suggested/);
    const selected = toggleCookingEffort(null, "minimal");
    expect([selected, toggleCookingEffort(selected, "minimal")]).toEqual(["minimal", null]);
    const confirmed = html(PreferencesStep, { ...props, cookingEffort: selected });
    expect(confirmed).toMatch(/aria-pressed="true"[^>]*>Minimal cooking/);
    expect(confirmed).not.toContain("Minimal cooking · Suggested");
  });

  it("moves body, activity, goal, preferences, and plan data through the reducer and manages pins", () => {
    // The plan on the screen reads the clock, and the settings below are made for NOW.
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
    let state = createOnboardingState(defaultSettings());
    const dispatch = (a: Parameters<typeof onboardingReducer>[1]) => { state = onboardingReducer(state, a); };
    for (const a of [
      { type: "set_weight_unit", value: "lb" }, { type: "edit_weight", value: "132.277" },
      { type: "edit_body", key: "heightCm", value: "165" }, { type: "edit_body", key: "birthYear", value: "1996" },
      { type: "set_sex", value: "female" },
    ] as const) dispatch(a);
    expectContains(html(BodyStep, { state, dispatch }),
      [`Age today: ${new Date().getFullYear() - 1996}`, "Feet and inches", "Weight in pounds"]);
    expect(state.trainingWeekdays).toEqual([]);
    dispatch({ type: "toggle_weekday", value: 3 });
    dispatch({ type: "toggle_weekday", value: 2 });
    dispatch({ type: "set_activity", value: "moderate" });
    expect(html(ActivityStep, { state, dispatch })).toContain("Training days");
    expect(state.trainingWeekdays).toEqual([2, 3]);
    dispatch({ type: "set_goal", value: "maintain" });
    expect(html(GoalStep, { state, dispatch })).toMatch(/aria-pressed="true"[^>]*>[\s\S]*Maintain/);
    expect(state.goal).toBe("maintain");
    dispatch({ type: "merge_flags", flags: ["vegetarian", "no_shellfish"] });
    dispatch({ type: "toggle_flag", flag: "vegetarian" });
    dispatch({ type: "merge_flags", flags: ["vegetarian"] });
    const prefs = html(PreferencesStep, { state, dispatch, onBlur: () => {}, classifying: false });
    expectContains(prefs, ["Vegetarian", "Foods to block"]);
    expect(prefs).not.toContain("Preferences for coach suggestions");
    expect(state.flags).not.toContain("vegetarian");

    const derived = buildCompletedSettings(defaultSettings(), state, NOW);
    expectContains(html(PlanStep, { state, base: defaultSettings(), dispatch }),
      [`${derived.activeTargetProfile!.training.kcal.toLocaleString()} kcal`, "Reset to suggested"]);
    expect(derived.weightKg).toBeCloseTo(60, 3);
    dispatch({ type: "edit_plan", field: "trainingKcal", value: 2300 });
    dispatch({ type: "edit_plan", field: "proteinG", value: 135 });
    const edited = buildCompletedSettings(defaultSettings(), state, NOW);
    expect(edited).toMatchObject({ trainingKcal: 2300, restKcal: null, proteinG: 135 });
    expect(edited.activeTargetProfile).toEqual(derived.activeTargetProfile);
    dispatch({ type: "reset_plan" });
    expect(state.planEdits).toEqual({ trainingKcal: null, restKcal: null, proteinG: null });
    expect(buildCompletedSettings(defaultSettings(), state, NOW))
      .toMatchObject({ trainingKcal: null, restKcal: null, proteinG: null });
    expect(buildCompletedSettings(PINS_BASE(), completeState(), NOW))
      .toMatchObject({ trainingKcal: 2400, restKcal: 1900, proteinG: 140 });
    expect(buildCompletedSettings(PINS_BASE(), onboardingReducer(completeState(), { type: "reset_plan" }), NOW))
      .toMatchObject({ trainingKcal: null, restKcal: null, proteinG: null });
    const plan = (base: Settings, planState: OnboardingState) => html(PlanStep, { state: planState, base, dispatch });
    expect(plan(PINS_BASE(), completeState())).not.toBe(plan(defaultSettings(), completeState()));
    expect(plan(PINS_BASE(), onboardingReducer(completeState(), { type: "reset_plan" })))
      .toBe(plan(defaultSettings(), completeState()));
  });
});

describe("constraint save failures, OnboardingFlow, and body-fat source", () => {
  it("warns on unreadable rules, 500 PUT, or persistent rev conflict, and still writes existing rows", async () => {
    const noLoad = makePersistence();
    expect(await persistCompletedOnboarding(defaultSettings(), completeState(), NOW, noLoad))
      .toMatchObject({ constraintsSaved: false, error: CONSTRAINTS_UNAVAILABLE });
    expect(noLoad.saveConstraints).not.toHaveBeenCalled();
    expect(html(OnboardingNotice, { message: CONSTRAINT_SAVE_WARNING })).toContain(CONSTRAINT_SAVE_WARNING);

    const already = makePersistence({
      loadConstraints: vi.fn(async () => ({ profile: SHELLFISH_PROFILE, rev: 4 })),
      saveConstraints: vi.fn(async () => ({ status: "ok" as const, profile: SHELLFISH_PROFILE, rev: 5 })),
    });
    expect(await persistCompletedOnboarding(defaultSettings(), completeState(), NOW, already))
      .toMatchObject({ constraintsSaved: true });
    expect(already.saveConstraints).toHaveBeenCalledWith({ baseRev: 4, dietChoices: { on: ["no_shellfish"], off: [] } }, 4);

    const put500 = makePersistence({
      loadConstraints: vi.fn(async () => ({ rev: 4, profile: FULL_PROFILE })),
      saveConstraints: (patch, rev) => putConstraints(patch, rev, {
        fetchImpl: vi.fn(async () => new Response(JSON.stringify({ error: "failed" }), {
          status: 500, headers: { "content-type": "application/json" },
        })),
      }),
    });
    expect(await persistCompletedOnboarding(defaultSettings(), completeState(), NOW, put500))
      .toMatchObject({ constraintsSaved: false, error: CONSTRAINTS_UNAVAILABLE });
    expect(html(OnboardingNotice, { message: CONSTRAINT_SAVE_WARNING })).toContain(CONSTRAINT_SAVE_WARNING);

    const conflict = makePersistence({
      loadConstraints: vi.fn(async () => ({ profile: FULL_PROFILE, rev: 4 })),
      saveConstraints: vi.fn(async () => ({ status: "conflict" as const, profile: FULL_PROFILE, rev: 5 })),
    });
    expect(await persistCompletedOnboarding(defaultSettings(), completeState(), NOW, conflict))
      .toMatchObject({ constraintsSaved: false, error: CONSTRAINTS_UNAVAILABLE });
    expect(conflict.saveConstraints).toHaveBeenCalledTimes(2);
  });

  it("gates Next on body/activity/goal and renders primary action classes, plan errors, and no_peanuts rename", () => {
    expect([isBodyStepComplete(createOnboardingState(defaultSettings())), isNextDisabled(0, false, false, false)])
      .toEqual([false, true]);
    expect([isBodyStepComplete(completeState()), isNextDisabled(0, false, false, true)]).toEqual([true, false]);
    expect([
      isNextDisabled(1, false, false, true, { activity: false, goal: false }),
      isNextDisabled(1, false, false, true, { activity: true, goal: false }),
      isNextDisabled(2, false, false, true, { activity: true, goal: false }),
      isNextDisabled(2, false, false, true, { activity: true, goal: true }),
    ]).toEqual([true, false, true, false]);
    for (const [initial, label] of [[0, "Next"], [5, "Use this plan"]] as const) {
      const attrs = btnAttrs(html(OnboardingFlow, { initial, initialSettings: defaultSettings() }), label);
      expect(attrs).toMatch(/class="[^"]*\bbtn-primary\b[^"]*"/);
      expect(attrs).not.toMatch(/bg-white/);
      expect(attrs).toMatch(/disabled=""/);
      expect(/class="([^"]*)"/.exec(attrs)?.[1].split(/\s+/).filter((t) => t.startsWith("btn")).join(" "))
        .toBe("btn btn-primary btn-md");
    }
    expectContains(html(OnboardingFlow, { initial: 5, initialSettings: defaultSettings() }),
      ["Your plan", "birth year", "activity level", "Skip for now"]);
    const state = createOnboardingState({ ...defaultSettings(), dietPrefs: { text: "No nuts", flags: ["no_nuts"] } });
    const prefs = html(PreferencesStep, { state, dispatch: () => {}, onBlur: () => {}, classifying: false });
    expect(state.flags).toContain("no_peanuts");
    expect(state.flags).not.toContain("no_nuts");
    expect(prefs).toContain("No peanuts");
    expect(prefs).not.toContain(">No nuts</button>");
  });

  it("carries, clears on edit, and omits body-fat source appropriately", () => {
    const at = new Date("2026-09-22T18:00:00Z");
    const carried = makeState([
      { type: "edit_body", key: "bodyFatPct", value: "32" },
      { type: "set_body_fat_source", source: "dexa", measuredOn: "2026-09-01" },
    ]);
    expect(buildCompletedSettings(defaultSettings(), carried, at))
      .toMatchObject({ bodyFatPct: 32, bodyFatSource: "dexa", bodyFatMeasuredOn: "2026-09-01" });
    const edited = onboardingReducer(
      onboardingReducer(carried, { type: "set_body_fat_source", source: "inbody", measuredOn: "2026-09-01" }),
      { type: "edit_body", key: "bodyFatPct", value: "30" },
    );
    expect(edited).toMatchObject({ bodyFatSource: null, bodyFatMeasuredOn: null });
    const noFat = makeState([{ type: "set_body_fat_source", source: "dexa", measuredOn: "2026-09-01" }]);
    expect(buildCompletedSettings(defaultSettings(), noFat, at))
      .toMatchObject({ bodyFatPct: null, bodyFatSource: null, bodyFatMeasuredOn: null });
  });
});
