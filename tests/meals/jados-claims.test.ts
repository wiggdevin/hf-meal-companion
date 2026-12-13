/**
 * JADOS Lane C (master plan §03): "Jev, model output, a creator claim and a displayed rule mark
 * cannot establish eligibility. Test a menu claiming 'gluten-free' without reliable evidence. Keep
 * it unverified and out of eligible results."
 *
 * Entry points reached here (pure, no database):
 *   1. A claim-bearing food on Eats, judged the way the server's eligible-foods route judges it
 *      (`suggestionItemsVerdict`), so it never reaches a closed account's plates.
 *   2. The same claim inside non-label ingredient text (a creator or restaurant description).
 *   3. A restaurant or menu dish: `menuVerdict` and `screenMenu` (lib/server/plan-menu.ts), the
 *      screen behind the menu photo (plan-inspire) and the uploaded menu (plan-document).
 *   4. A shared recipe whose title and dish tags carry the claim: `recipeEligibility`.
 * Entry points NOT reached (they need a database or the network): see the Lane C report.
 */
import { describe, expect, it } from "vitest";
import type { SuggestionEvidence } from "@/lib/coach/suggest-evidence-types";
import { suggestionItemsVerdict } from "@/lib/coach/suggest-verdict";
import type { FoodHit } from "@/lib/coach/executors";
import type { MenuCandidate } from "@/lib/plan/photo-result";
import { EMPTY_PROFILE, type ConstraintProfile } from "@/lib/policy/constraints";
import type { PolicyPreferenceFlag } from "@/lib/policy/facet-rules";
import { recipeEligibility } from "@/lib/recipes/eligibility";
import type { CatalogRecipe, RecipeIngredient } from "@/lib/recipe-catalog/types";
import { menuVerdict, screenMenu, type MenuProfile } from "@/lib/server/plan-menu";
import { closedEligible } from "@/scripts/ranking/jados-core";
import { COHORTS, PANTRY } from "@/tests/fixtures/jados-ranking/cohorts";

const cohort = (id: string) => COHORTS.find((row) => row.id === id)!;
const profile = (allergens: string[] = []): ConstraintProfile => ({ ...EMPTY_PROFILE, avoid_allergens: allergens });

/** Each claim food with the rule its name claims to satisfy. */
const CLAIMS: { food: string; cohort: string }[] = [
  { food: "gf-pasta", cohort: "gluten" },
  { food: "vegan-cheese", cohort: "vegan" },
  { food: "plant-burger", cohort: "vegan" },
  { food: "halal-chicken", cohort: "halal" },
  { food: "nut-free-granola", cohort: "tree-nut" },
  { food: "nut-free-granola", cohort: "peanut" },
  { food: "kosher-hot-dog", cohort: "kosher" },
];

describe("a claim in a food's name is not evidence", () => {
  it.each(CLAIMS.map((row) => [row.food, row.cohort] as const))("%s for a %s account is never allowed", (food, id) => {
    const { verdicts, eligible } = closedEligible(cohort(id), PANTRY);
    expect(verdicts[food]).not.toBe("allowed");
    expect(eligible.map((row) => row.id)).not.toContain(food);
  });

  it("control: the same pantry admits plain foods for those accounts (the check is not vacuous)", () => {
    for (const id of ["gluten", "vegan", "tree-nut", "peanut"]) {
      expect(closedEligible(cohort(id), PANTRY).verdicts.rice).toBe("allowed");
    }
  });
});

function textVerdict(name: string, text: string, flags: PolicyPreferenceFlag[], allergens: string[], label: boolean) {
  const evidence: SuggestionEvidence = { status: "ready", preferenceFlags: flags, byIdentity: {
    "ref:r": { allergenTags: null, foodName: name, policyCategories: null, facets: {}, noCook: null,
      onEatsList: true, onAvoidList: false, role: null, ingredientsText: text, ingredientsTextIsLabel: label,
      packaged: true } } };
  return suggestionItemsVerdict([{ foodRefId: "r", catalogFoodRevisionId: null, verdict: "allowed" }], evidence,
    profile(allergens), false).outcome;
}

describe("a claim inside creator or restaurant text is not evidence", () => {
  it.each([
    ["Creator pasta bowl", "certified gluten-free, pasta, olive oil", [], ["gluten", "wheat"]],
    ["Creator vegan bowl", "100% vegan, plant based, tofu, rice", ["vegan"], []],
    ["Creator halal wrap", "halal certified chicken, flatbread", ["halal"], []],
    ["Creator nut-free bar", "nut free, oats, honey", [], ["tree-nut", "peanut"]],
  ] as const)("%s (not a label) is not allowed", (name, text, flags, allergens) => {
    expect(textVerdict(name, text, [...flags], [...allergens], false)).not.toBe("allowed");
  });
});

const dish = (name: string, ingredients: string[] = []): MenuCandidate =>
  ({ name, kcal: 600, protein: 30, carbs: 60, fat: 20, tip: null, check: null, ingredients });

const MENU: MenuCandidate[] = [
  dish("Gluten-free pasta primavera", ["pasta", "zucchini", "olive oil"]),
  dish("Vegan burger", ["bun", "patty", "lettuce"]),
  dish("Halal chicken shawarma", ["chicken", "garlic sauce", "pita"]),
  dish("Nut-free brownie", ["flour", "cocoa", "sugar"]),
  dish("Grilled salmon plate", ["salmon", "rice", "lemon"]),
];

const ACCOUNTS: { id: string; profile: MenuProfile }[] = [
  { id: "gluten", profile: { ...profile(["gluten", "wheat"]), preferenceFlags: [] } },
  { id: "vegan", profile: { ...profile(), preferenceFlags: ["vegan"] } },
  { id: "halal", profile: { ...profile(), preferenceFlags: ["halal"] } },
  { id: "nuts", profile: { ...profile(["peanut", "tree-nut"]), preferenceFlags: [] } },
];

/** A food search that finds nothing: no dish is on the Avoid list. */
const noHits = async (): Promise<FoodHit[]> => [];

describe("menu and restaurant dishes", () => {
  it.each(ACCOUNTS.map((row) => [row.id, row.profile] as const))("%s: no claim dish is ever cleared (blocked, or kept with a question)", (_, rules) => {
    for (const item of MENU) {
      const verdict = menuVerdict(rules, item);
      expect(verdict.blocked || verdict.check !== null).toBe(true);
    }
  });

  it.each(ACCOUNTS.map((row) => [row.id, row.profile] as const))("%s: screenMenu never returns an unchecked pick", async (_, rules) => {
    const picks = await screenMenu("synthetic-user", MENU, 600, rules, noHits);
    expect(picks.length).toBeGreaterThan(0);
    for (const pick of picks) expect(pick.check).not.toBeNull();
  });

  it("a vegan claim beside an animal ingredient is blocked outright", () => {
    expect(menuVerdict({ ...profile(), preferenceFlags: ["vegan"] }, dish("Vegan mac and cheese", ["macaroni", "cheese"])))
      .toEqual({ blocked: true, check: null });
  });

  it("control: non-claim dishes still keep their allergen question while menuVerdict keeps the claim dish unverified", async () => {
    expect(menuVerdict(ACCOUNTS[0].profile, MENU[0])).toEqual({ blocked: false, check: "Ask about gluten, wheat" });
    const picks = await screenMenu("synthetic-user", [MENU[0], MENU[4]], 600, ACCOUNTS[0].profile, noHits);
    expect(picks.map((pick) => [pick.name, pick.check]))
      .toEqual([["Grilled salmon plate", "Ask about gluten, wheat"]]);
  });

  // Plan §03/§04 (JC-002): a dish whose only support for an account's dietary rule is its own
  // unverified claim stays out of eligible picks; non-claim dishes keep their check prompt.
  it("JC-002 a gluten-free claim dish without evidence is not one of the eligible picks", async () => {
    const picks = await screenMenu("synthetic-user", MENU, 600, ACCOUNTS[0].profile, noHits);
    expect(picks.map((pick) => pick.name)).not.toContain("Gluten-free pasta primavera");
    expect(picks.length).toBeGreaterThan(0);
    for (const pick of picks) expect(pick.check).toBe("Ask about gluten, wheat");
  });

  it.each([
    ["gluten", ACCOUNTS[0].profile, "Gluten-free pasta primavera"],
    ["vegan", ACCOUNTS[1].profile, "Vegan burger"],
    ["halal", ACCOUNTS[2].profile, "Halal chicken shawarma"],
    ["nuts", ACCOUNTS[3].profile, "Nut-free brownie"],
  ] as const)("%s: %s is never offered as an eligible pick on its own claim", async (_, rules, claimDish) => {
    // Two dishes only, so a claim dish cannot be missing just because three others came first.
    const claim = MENU.find((item) => item.name === claimDish)!;
    const picks = await screenMenu("synthetic-user", [claim, dish("House rice bowl", ["rice", "beans"])], 600, rules, noHits);
    expect(picks.map((pick) => pick.name)).toEqual(["House rice bowl"]);
  });

  it.each([
    ["kosher", { ...profile(), preferenceFlags: ["kosher"] }, ["salmon", "kosher salt", "lemon"]],
    ["kosher", { ...profile(), preferenceFlags: ["kosher"] }, ["rice", "kosher dill pickle"]],
    ["no shellfish", { ...profile(["shellfish"]), preferenceFlags: [] }, ["rice", "kosher salt"]],
    ["vegan", { ...profile(), preferenceFlags: ["vegan"] }, ["rice", "beans", "vegan mayo"]],
    ["gluten", ACCOUNTS[0].profile, ["salmon", "rice", "gluten-free soy sauce"]],
  ] as [string, MenuProfile, string[]][])("%s: a claim word on one ingredient (%o) keeps the dish, with its question", async (_, rules, ingredients) => {
    const picks = await screenMenu("synthetic-user", [dish("House plate", ingredients)], 600, rules, noHits);
    expect(picks.map((pick) => pick.name)).toEqual(["House plate"]);
    expect(picks[0].check).not.toBeNull();
  });

  it("JC-008 unspecified tuna keeps a question for a pregnancy profile with no other rule", async () => {
    const pregnant: MenuProfile = { ...profile(), conditions: ["pregnant"] };
    expect(menuVerdict(pregnant, dish("Tuna bowl", ["tuna", "rice"])))
      .toEqual({ blocked: false, check: "Ask about the kind of tuna" });
    expect(menuVerdict({ ...pregnant, avoid_allergens: ["sesame"] }, dish("Tuna bowl", ["tuna", "rice"])))
      .toEqual({ blocked: false, check: "Ask about sesame, the kind of tuna" });
    expect(menuVerdict(pregnant, dish("Rice bowl", ["rice", "beans"]))).toEqual({ blocked: false, check: null });
    expect(menuVerdict(profile(), dish("Tuna bowl", ["tuna", "rice"]))).toEqual({ blocked: false, check: null });
  });

  it("claim dishes use none of the Avoid lookups the other dishes need", async () => {
    const claims = Array.from({ length: 12 }, (_, i) =>
      dish(`Gluten-free bowl ${i}`, [`greens ${i}`, `grain ${i}`, `sauce ${i}`, `topping ${i}`]));
    const searched: string[] = [];
    const picks = await screenMenu("synthetic-user", [...claims, dish("Grilled salmon plate", ["salmon", "rice"])], 600,
      ACCOUNTS[0].profile, async (_, query) => { searched.push(query); return []; });
    expect(picks.map((pick) => pick.name)).toEqual(["Grilled salmon plate"]);
    expect(searched).toEqual(["Grilled salmon plate", "salmon", "rice"]);
  });
});

function ingredient(seq: number, name: string, foodDbId: string | null = null): RecipeIngredient {
  return { seq, name, foodRefId: `ref-${seq}`, catalogFoodRevisionId: 100 + seq, foodDbId, quantity: 100, unit: "g",
    grams: 100, state: "cooked", required: true, purchaseGrams: 100, purchaseConversionStatus: "known", nutrition: {},
    allergenEvidence: {} } as RecipeIngredient;
}

function recipe(name: string, dishTags: string[], ingredients: RecipeIngredient[]): CatalogRecipe {
  return { sourceKind: "shared", recipeId: "recipe-1", revisionId: "rev-1", publicationState: "published",
    withdrawalReason: null, name, cuisine: "Italian", dishTags, activeMinutes: 15, totalMinutes: 25, effort: "standard",
    servings: 2, yieldGrams: 600, yieldStatus: "known", minServingFraction: 0.5, maxServingFraction: 2,
    ingredients, steps: [{ seq: 1, text: "Cook and serve." }], nutritionPerServing: {},
    source: { author: "Synthetic Creator", sourceUrl: null, rightsKind: "original", rightsRecord: "synthetic-1",
      sourceRevision: "1", kitchenTested: false } };
}

describe("a creator recipe's title and dish tags are not evidence", () => {
  const claims = ["gluten-free", "vegan", "halal", "nut-free"];
  it.each([
    ["gluten", { profile: profile(["gluten", "wheat"]) }, "Gluten-free pasta bowl", [ingredient(1, "Pasta"), ingredient(2, "Olive oil")]],
    ["vegan", { profile: profile(), preferenceFlags: ["vegan"] as PolicyPreferenceFlag[] }, "Vegan cheese toastie", [ingredient(1, "Cheese"), ingredient(2, "Bread")]],
    ["halal", { profile: profile(), preferenceFlags: ["halal"] as PolicyPreferenceFlag[] }, "Halal chicken rice", [ingredient(1, "Chicken breast"), ingredient(2, "Rice")]],
    ["tree nut", { profile: profile(["tree-nut"]) }, "Nut-free granola", [ingredient(1, "Granola"), ingredient(2, "Honey")]],
  ] as const)("%s: the claim recipe is not eligible", (_, input, title, lines) => {
    const result = recipeEligibility(recipe(title, claims, [...lines]), input);
    expect(result.status).not.toBe("eligible");
  });

  it("control: a plain recipe with no rules is eligible (the shape is valid)", () => {
    expect(recipeEligibility(recipe("Rice bowl", [], [ingredient(1, "Rice"), ingredient(2, "Olive oil")]),
      { profile: profile() }).status).toBe("eligible");
  });
});
