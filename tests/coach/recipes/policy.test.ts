import { describe, expect, it, vi } from "vitest";
import type { CoachAction, GroundedActionItem } from "@/lib/coach/actions";
import { hydrateFoodIdeas } from "@/lib/coach/blocks/hydrate-food-ideas";
import { composeMeal } from "@/lib/coach/compose";
import type { FoodHit } from "@/lib/coach/executors";
import { filterRecipeActions, filterRecipeMeal, recipeToolResult, rejectRecipeIngredients } from "@/lib/coach/recipe-policy";
import type { SuggestionEvidence } from "@/lib/coach/suggest-policy";
import { TEST_PROFILE as DEFAULT_PROFILE } from "@/tests/helpers/constraint-profile";
import { facts as baseFacts, judgment, recipeItem as item, recipeRef as REF } from "../_w4c3_suggest_harness";

const TARGET = { kcal: 500, protein: 35, carbs: 45, fat: 18 };
const hit = (name: string, ref: string): FoodHit => ({
  foodRefId: ref, name, brand: null, kcalPer100g: 150, proteinPer100g: 18, carbsPer100g: 8, fatPer100g: 5,
  prefStatus: "eats", catalogFoodRevisionId: 1, allergenTags: [], category: null, checkedAllergens: ["gluten", "dairy", "apple"],
});
const facts = (over: Partial<SuggestionEvidence["byIdentity"][string]> = {}) => baseFacts({ noCook: true, role: null, ...over });
const soyEv = (cRef: string, tRef: string): SuggestionEvidence => ({
  status: "ready", preferenceFlags: ["no_soy"],
  byIdentity: {
    [`ref:${cRef}`]: facts({ foodName: "chicken breast", facets: { human_food: judgment(1), contains_soy: judgment(0) } }),
    [`ref:${tRef}`]: facts({ foodName: "smoked tofu", facets: { human_food: judgment(1), contains_soy: judgment(1) } }),
  },
});
const avoidEv = (ref: string, extra: Record<string, SuggestionEvidence["byIdentity"][string]> = {}): SuggestionEvidence => ({
  status: "ready", preferenceFlags: [], byIdentity: { ...extra, [`ref:${ref}`]: facts({ onEatsList: false, onAvoidList: true }) },
});
const save = (actionId: string, items: GroundedActionItem[], flagged: string[] = []): CoachAction =>
  ({ kind: "save_recipe", actionId, flagged, name: "Dinner", items });

describe("recipe composition policy", () => {
  it("skips a facet-blocked ingredient, names the facet and preference, and keeps the rest", async () => {
    const [cRef, tRef] = [REF("c1"), REF("t1")];
    const res = await rejectRecipeIngredients("u1", [item("chicken breast", cRef), item("smoked tofu", tRef)],
      DEFAULT_PROFILE, { evidence: soyEv(cRef, tRef) });
    expect(res.items.map((f) => f.name)).toEqual(["chicken breast"]);
    expect(res.refusals).toEqual([{ foodRefId: tRef, name: "smoked tofu", verdict: "blocked", facet: "contains_soy",
      preference: "no_soy", message: "Skipped smoked tofu: contains soy (your no-soy preference)." }]);
  });
  it.each([
    ["missing low-FODMAP evidence", "chicken stock", REF("s1"), ["low_fodmap"] as const, { policyCategories: null }, DEFAULT_PROFILE,
      { verdict: "unverified", facet: "onion_garlic", preference: "low_fodmap",
        message: "Cannot verify chicken stock for your low-FODMAP preference — marked Not verified." }],
    ["Avoid-listed ingredient", "avoided food", REF("a1"), [] as const, { onEatsList: false, onAvoidList: true }, DEFAULT_PROFILE,
      { verdict: "blocked", facet: "avoid_list", preference: "avoid_list", message: "Skipped avoided food: on your Avoid list." }],
    ["pregnancy/tuna mercury via foodName", "canned tuna", REF("t2"), [] as const,
      { ingredientsText: "Water, salt.", foodName: "Canned tuna" }, { ...DEFAULT_PROFILE, avoid_allergens: [], conditions: ["pregnant"] },
      { verdict: "unverified", message: "Cannot verify canned tuna: unspecified tuna — mercury varies by species. Check the "
        + "label for the kind, or ask your clinician about mercury limits during pregnancy. — marked Not verified." }],
  ])("rejects %s", async (_l, name, ref, flags, over, profile, expected) => {
    const evidence: SuggestionEvidence = { status: "ready", preferenceFlags: [...flags], byIdentity: { [`ref:${ref}`]: facts(over) } };
    const res = await rejectRecipeIngredients("u1", [item(name, ref)], profile, { evidence });
    expect(res.items).toEqual([]);
    expect(res.refusals[0]).toMatchObject(expected);
  });
  it("carries refusal copy on the tool payload and never drops Avoid items silently", async () => {
    const [cRef, tRef, aRef] = [REF("c1"), REF("t1"), REF("a1")];
    const searchFoods = vi.fn(async (_u: string, q: string) =>
      q === "chicken" ? [hit("chicken breast", cRef)] : q === "tofu" ? [hit("smoked tofu", tRef)] : []);
    const soy = await filterRecipeMeal("u1", await composeMeal("u1", { wish: "make me chicken and tofu for dinner", target: TARGET },
      DEFAULT_PROFILE, { searchFoods }), DEFAULT_PROFILE, { evidence: soyEv(cRef, tRef) });
    const msg = "Skipped smoked tofu: contains soy (your no-soy preference).";
    expect([soy.meal?.items.map((f) => f.name), soy.meal?.refusals]).toEqual([["chicken breast"], [msg]]);
    expect(recipeToolResult({ ok: true, block: "food_ideas" }, soy.refusals)).toMatchObject({ refusals: [msg] });
    const avoided = { ...hit("avoided food", aRef), prefStatus: "avoid" as const };
    const av = await filterRecipeMeal("u1", await composeMeal("u1", { wish: "make an avoided recipe", target: TARGET },
      DEFAULT_PROFILE, { searchFoods: async (_u, q) => (q === "avoided" ? [avoided] : []) }),
    DEFAULT_PROFILE, { evidence: avoidEv(aRef) });
    expect([av.meal, av.refusals]).toEqual([null, ["Skipped avoided food: on your Avoid list."]]);
    expect(hydrateFoodIdeas("recipe-card", av.meal ? [av.meal] : [])).toBeNull();
  });
  it.each([
    ["all-refused save action", () => {
      const ref = REF("a1"); const entry = item("avoided food", ref);
      return { action: save("save-1", [entry]), evidence: avoidEv(ref),
        refusals: ["Skipped avoided food: on your Avoid list."], assertItem: () => expect(entry.verdict).toBe("allowed") };
    }],
    ["mixed recipe with Avoid-list item", () => {
      const [rRef, pRef] = [REF("r1"), REF("p1")];
      return { action: save("save-mixed", [item("rice", rRef), item("peanuts", pRef)]),
        evidence: avoidEv(pRef, { [`ref:${rRef}`]: facts({ foodName: "rice" }) }), refusals: ["Skipped peanuts: on your Avoid list."] };
    }],
    ["grounded blocked item with empty fresh evidence", () => ({
      action: save("save-2", [item("avoided food", REF("a2"), "blocked")], ["avoided food"]),
      evidence: { status: "ready" as const, preferenceFlags: [], byIdentity: {} },
      refusals: ["Skipped avoided food: not verified as human food."],
    })],
  ])("refuses save_recipe action: %s", async (_l, build: () => {
    action: ReturnType<typeof save>; evidence: ReturnType<typeof avoidEv>; refusals: string[]; assertItem?: () => void;
  }) => {
    const { action, evidence, refusals, assertItem } = build();
    const res = await filterRecipeActions("u1", [action], DEFAULT_PROFILE, { evidence });
    assertItem?.();
    expect([res.actions, res.refusals]).toEqual([[], refusals]);
    expect(res.refusals[0]).not.toContain("\n");
  });
});
