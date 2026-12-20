import { beforeEach, describe, expect, it, vi } from "vitest";
import { isLiteralName } from "@/components/custom-rule-text";
import { EMPTY_PROFILE, evaluatePolicy, loadProfile } from "@/lib/policy/constraints";
import { matchesRule } from "@/lib/policy/custom-rules";
import { persistCompletedOnboarding } from "@/lib/profile/onboarding-client";
import { constraintPatchForFlags, createOnboardingState, onboardingReducer } from "@/lib/profile/onboarding-state";
import { completeRuleReview, getProfile, getRuleReviewStatus, normalizeAllergens, putProfile } from "@/lib/server/constraints";
import { defaultSettings } from "@/lib/store";
import type { Settings } from "@/lib/types";
import { resetTestAccount } from "@/tests/helpers/account";
import { ROW, fakeClient, type Row } from "./_helpers";

beforeEach(async () => { await resetTestAccount(); });
const prof = (avoid: string[]) => ({ avoid_allergens: avoid, avoid_food_ref_ids: [], banned_categories: [], conditions: [], notes: null });
const rule = (text: string) => ({ id: "00000000-0000-4000-8000-000000000000", kind: "ingredient" as const, text });
const food = { foodRefId: null, category: null, onEatsList: false, onAvoidList: false };

function firstWriteTable() {
  const state: { row: Record<string, unknown> | null; reads: number } = { row: null, reads: 0 };
  const after = (error: Record<string, unknown> | null = null) => {
    const done = { select: () => done, eq: () => done, maybeSingle: async () => ({ data: error ? null : state.row, error }) };
    return done;
  };
  const client = (stale: boolean) => ({
    from: () => {
      const c = {
        select: () => c, eq: () => c,
        maybeSingle: async () => ({ data: stale && ++state.reads <= 1 ? null : state.row, error: null }),
        upsert: (n: Record<string, unknown>) => { state.row = n; return after(); },
        insert: (n: Record<string, unknown>) => {
          if (state.row) return after({ code: "23505", message: "duplicate key" });
          state.row = n;
          return after();
        },
        update: (n: Record<string, unknown>) => { state.row = { ...state.row, ...n }; return after(); },
      };
      return c;
    },
  }) as never;
  return { state, client };
}

describe("neutral defaults, allergen normalization, and custom rules", () => {
  it("leaves empty rows unrestricted, blocks padded/cased allergens, requires evidence, and normalizes lists", () => {
    expect([EMPTY_PROFILE, loadProfile(null)]).toEqual([
      { avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [] },
      { avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [] },
    ]);
    expect(loadProfile({ avoid_allergens: ["sesame"] }))
      .toEqual({ avoid_allergens: ["sesame"], avoid_food_ref_ids: [], banned_categories: [], conditions: [] });
    for (const tag of ["gluten", "dairy", "apple"]) {
      expect(evaluatePolicy(EMPTY_PROFILE, { ...food, allergenTags: [tag], category: [], onEatsList: true }), tag)
        .toEqual({ verdict: "allowed" });
    }
    expect(evaluatePolicy({ ...EMPTY_PROFILE, avoid_allergens: ["gluten"] },
      { ...food, allergenTags: ["Gluten "], category: [], onEatsList: true }))
      .toMatchObject({ verdict: "blocked", reason: "allergen:gluten" });
    for (const stored of ["gluten ", "  GLUTEN", "Gluten\t", " gluten "]) {
      expect(evaluatePolicy(prof([stored, "dairy", "apple"]), { ...food, allergenTags: ["gluten"] }).verdict).toBe("blocked");
    }
    expect(evaluatePolicy(prof(["gluten"]), { ...food, allergenTags: [" Gluten "] }).verdict).toBe("blocked");
    expect(evaluatePolicy(prof(["gluten", "dairy", "apple"]), { ...food, allergenTags: ["soy"],
      allergenEvidence: { dairy: { level: "not_listed", labelComplete: true } }, checkedAllergens: ["gluten", "apple"] }).verdict)
      .toBe("allowed");
    expect(evaluatePolicy(prof(["gluten", "dairy", "apple"]), { ...food, allergenTags: ["soy"] }).verdict).toBe("unverified");
    expect([normalizeAllergens(["gluten ", "DAIRY", " apple"]), normalizeAllergens(["gluten", "   ", "dairy"]),
      normalizeAllergens(["gluten", "Gluten ", " GLUTEN"])]).toEqual([["gluten", "dairy", "apple"], ["gluten", "dairy"], ["gluten"]]);
  });
  it("validates literal custom-rule names against matchesRule", () => {
    for (const t of [
      "garlic", "Thai red curry paste", "extra virgin olive oil", "free-range eggs", "South Indian", "crème fraîche", "7-Up",
      "free range eggs", "high fructose corn syrup", "low sodium soy sauce", "St. John's wort", "gluten-free bread",
      "sugar-free gum", "all-purpose flour", "no-bake cookies", "ready-to-eat meals",
    ]) expect(isLiteralName(t), t).toBe(true);
    for (const t of [
      "allergic to garlic", "I can't eat garlic", "avoid garlic", "no garlic", "garlic, onion", "garlic and onion",
      "garlic or onion", "garlic & onion", "garlic/onion", "garlic causes hives", "garlic makes me sick", "gluten free",
      "sugar-free", "garlic.", "less than 5g sugar", "avoid-garlic", "garlic—or onion", "garlic – onion", "gluten\u2011free",
      "garlic triggers hives", "reaction to garlic", "low sugar", "high protein", "foods containing garlic",
      "anything with garlic", "garlic • onion", "garlic | onion", "garlic * onion",
    ]) expect(isLiteralName(t), t).toBe(false);
    expect([matchesRule("garlic", rule("garlic, onion")), matchesRule("garlic", rule("garlic causes hives")),
      matchesRule("roasted garlic", rule("garlic")), matchesRule("free range eggs", rule("free-range eggs"))])
      .toEqual([false, false, true, true]);
  });
});
describe("constraint_profiles persistence, review, and onboarding", () => {
  it("reads rows, updates freely, normalizes, guards first-write race, and enforces rule review", async () => {
    const existing = await getProfile(fakeClient(ROW), "u1"), missing = await getProfile(fakeClient(null), "u1");
    expect([existing.rev, existing.profile.conditions, existing.profile.avoid_allergens, missing.rev, missing.profile]).toEqual([
      3, ["ulcerative colitis"], ["gluten", "dairy", "apple"], 0,
      { avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [], conditions: [], notes: null, custom_rules: [] },
    ]);
    const applied = { rows: [] as Row[] }, revApplied = { rows: [] as Row[] };
    expect((await putProfile(fakeClient(ROW, applied), "u1", { baseRev: 3, avoidAllergens: ["gluten", "apple"] })).status).toBe("ok");
    expect(applied.rows.at(-1)).toMatchObject({ rev: 4, avoid_allergens: ["gluten", "apple"] });
    expect((await putProfile(fakeClient(ROW, applied), "u1", { baseRev: 3, avoidAllergens: [] })).status).toBe("ok");
    expect(applied.rows.at(-1)).toMatchObject({ avoid_allergens: [] });
    await putProfile(fakeClient(ROW, applied), "u1", { baseRev: 3, avoidAllergens: [" Gluten ", "gluten", "", "SOY"] });
    expect(applied.rows.at(-1)).toMatchObject({ avoid_allergens: ["gluten", "soy"] });
    expect((await putProfile(fakeClient(null, applied), "u1", { baseRev: 0 })).status).toBe("ok");
    expect(applied.rows.at(-1)).toMatchObject({ user_id: "u1", rev: 1, avoid_allergens: [], banned_categories: [], conditions: [] });
    const stale = await putProfile(fakeClient(ROW), "u1", { baseRev: 2, conditions: ["x"] });
    expect(stale).toMatchObject({ status: "conflict", current_rev: 3, entity: "constraint_profiles" });
    if (stale.status === "conflict") expect(stale.value.conditions).toEqual(["ulcerative colitis"]);
    const race = firstWriteTable();
    expect((await putProfile(race.client(false), "u1", { baseRev: 0, avoidAllergens: ["peanut"] })).status).toBe("ok");
    race.state.reads = 0;
    expect(await putProfile(race.client(true), "u1", { baseRev: 0, conditions: ["Pregnant"] }))
      .toMatchObject({ status: "conflict", current_rev: 1 });
    expect(race.state.row).toMatchObject({ avoid_allergens: ["peanut"], rev: 1 });
    const pending = { ...ROW, rule_review_required: true, rule_reviewed_at: null };
    expect(await getRuleReviewStatus(fakeClient(pending), "u1")).toEqual({
      required: true, rev: 3, candidateAllergens: ["gluten", "dairy", "apple"], candidateCategories: ["simple_sugars"],
    });
    await expect(putProfile(fakeClient(pending), "u1", { baseRev: 3, avoidAllergens: ["dairy", "apple"] }))
      .rejects.toMatchObject({ code: "rule_review_required", status: 409 });
    const choices = { allergens: { gluten: "keep", dairy: "remove", apple: "remove" }, categories: { simple_sugars: "keep" } } as const;
    expect((await completeRuleReview(fakeClient(pending, revApplied), "u1", 3, choices)).status).toBe("ok");
    expect(revApplied.rows.at(-1)).toMatchObject({ rev: 4, avoid_allergens: ["gluten"], banned_categories: ["simple_sugars"],
      rule_review_required: false, rule_reviewed_at: expect.any(String) });
    expect(await completeRuleReview(fakeClient(pending), "u1", 2, choices)).toMatchObject({ status: "conflict", current_rev: 3 });
    await expect(completeRuleReview(fakeClient(pending), "u1", 3, {
      allergens: { gluten: "keep" }, categories: { simple_sugars: "keep" },
    })).rejects.toMatchObject({ code: "incomplete_review", status: 400 });
  });
  it("starts onboarding empty, writes a row without chips, and maps only chosen chips", async () => {
    const base = defaultSettings(), init = createOnboardingState(base), empty = prof([]);
    const state = ([
      { type: "set_sex", value: "female" }, { type: "edit_body", key: "birthYear", value: "1996" },
      { type: "edit_body", key: "heightCm", value: "165" }, { type: "edit_weight", value: "132" },
      { type: "set_activity", value: "moderate" }, { type: "set_goal", value: "recomp" },
    ] as Parameters<typeof onboardingReducer>[1][]).reduce(onboardingReducer, init);
    const saveConstraints = vi.fn(async () => ({ status: "ok" as const, profile: empty, rev: 1 }));
    const res = await persistCompletedOnboarding(base as Settings, state, new Date("2026-10-26T09:00:00.000Z"), {
      saveLocal: vi.fn(), saveSynced: vi.fn(async () => undefined), saveWeighIn: vi.fn(async () => null),
      loadConstraints: vi.fn(async () => ({ profile: empty, rev: 0 })), saveConstraints,
      localDate: () => "2026-10-26", hasWeighIn: () => true, openFoodWorld: async () => {},
    });
    expect([init.trainingWeekdays, init.flags, res.constraintsSaved, constraintPatchForFlags(["no_shellfish", "low_fodmap"], empty)])
      .toEqual([[], [], true, { avoidAllergens: ["shellfish"], bannedCategories: ["onion_garlic", "beans"] }]);
    expect(saveConstraints).toHaveBeenCalledWith({ baseRev: 0 }, 0);
  });
});
