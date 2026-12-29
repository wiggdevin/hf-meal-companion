// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetTestAccount } from "@/tests/helpers/account";
import type { Food } from "@/lib/foods";
import { foodRulesKey, type VerifiedEligibleSet } from "@/lib/foods/rule-marks";
import { foodRulesEpoch } from "@/lib/foods/rules-epoch";
import type { RecipeCandidate, RecipeNutrient } from "@/lib/recipe-catalog/types";
import { phoneRulesKey, UNJUDGED_RECIPE_RULES } from "@/lib/recipes/recipe-freshness";
import type { ResolvedSlot } from "@/lib/types";
import { openInputsFor } from "@/scripts/ranking/jados-core";
import { COHORTS } from "@/tests/fixtures/jados-ranking/cohorts";
import { alertEl, btn, click, fbtn, fbtns, ftxt, qbtn, qtxt } from "./_fixtures";

const mocked = vi.hoisted(() => ({
  loadEligible: vi.fn(), listRecipes: vi.fn(), allRows: vi.fn(), favoriteMealSlots: vi.fn(),
  recipeAccess: { enabled: true, loading: false, unavailable: false, retry: vi.fn() },
  searchCatalogRecipes: vi.fn(), previewRecipePlan: vi.fn(), acceptRecipePlan: vi.fn(),
}));
vi.mock("@/lib/foods/eligible-client", async (o) => ({ ...(await o<typeof import("@/lib/foods/eligible-client")>()), loadEligibleLocalFoodIds: mocked.loadEligible }));
vi.mock("@/lib/recipes-client", () => ({ listRecipes: mocked.listRecipes }));
vi.mock("@/lib/sync/idb", async (o) => ({ ...(await o<typeof import("@/lib/sync/idb")>()), allRows: mocked.allRows }));
vi.mock("@/lib/favorite-meals-client", () => ({ favoriteMealSlots: mocked.favoriteMealSlots }));
vi.mock("@/lib/recipe-access-client", () => ({ useRecipeAccess: () => mocked.recipeAccess }));
vi.mock("@/lib/recipe-catalog-client", async (o) => ({ ...(await o<typeof import("@/lib/recipe-catalog-client")>()), searchCatalogRecipes: mocked.searchCatalogRecipes }));
vi.mock("@/lib/recipe-plan-client", async (o) => ({
  ...(await o<typeof import("@/lib/recipe-plan-client")>()),
  previewRecipePlan: mocked.previewRecipePlan, acceptRecipePlan: mocked.acceptRecipePlan,
}));

import { defaultSettings, loadStore, saveStore } from "@/lib/store";
import MealSwapSheet from "@/components/MealSwapSheet";

const target = { kcal: 560, protein: 38, carbs: 58, fat: 18 };
const nutrient = (value: number | null, status: RecipeNutrient["status"] = "known"): RecipeNutrient => ({ value, status, sourceRevisionId: 101 });
const ing = (name: string, ref: string, revId: number, k: number, p: number, c: number, f: number) => [{
  seq: 1, name, foodRefId: ref, catalogFoodRevisionId: revId, quantity: 80, unit: "g", grams: 80, state: "raw" as const,
  required: true, purchaseGrams: 80, purchaseConversionStatus: "known" as const, allergenEvidence: {},
  nutrition: { kcal: nutrient(k), protein: nutrient(p), carbs: nutrient(c), fat: nutrient(f) },
}];
const makeRecipe = (id: string, rev: string, name: string, over: Partial<RecipeCandidate> = {}): RecipeCandidate => {
  const n = { kcal: nutrient(520), protein: nutrient(34), carbs: nutrient(55), fat: nutrient(16) };
  return {
    recipeId: `00000000-0000-4000-8000-${id}`, revisionId: rev, name, sourceKind: "shared", publicationState: "published",
    withdrawalReason: null, cuisine: "American", dishTags: ["lunch", "dinner"], activeMinutes: 15, totalMinutes: 25,
    effort: "minimal", servings: 2, yieldGrams: 700, yieldStatus: "known", minServingFraction: 0.5, maxServingFraction: 2,
    ingredients: [
      { ...ing("Black beans, cooked", "ref-beans", 101, 520, 34, 55, 16)[0], quantity: 200, grams: 200, state: "cooked", purchaseGrams: 200 },
      { ...ing("Bell pepper", "ref-pepper", 102, 40, 2, 8, 0)[0], seq: 2, quantity: 120, grams: 120, purchaseGrams: 120 },
    ],
    steps: [{ seq: 1, text: "Combine and serve." }], nutritionPerServing: n,
    source: { author: "JADOS Kitchen", sourceUrl: null, rightsKind: "original", rightsRecord: "original-1", sourceRevision: "1", kitchenTested: true },
    eligibility: { status: "eligible", reasons: [] }, ruleMark: null, ruleMarkRulesKey: phoneRulesKey(), ...over,
  };
};
const OATS = makeRecipe("000000000001", "rev-oats", "Banana yogurt overnight oats", { dishTags: ["breakfast"], ingredients: ing("Rolled oats", "ref-oats", 201, 480, 28, 66, 10) });
const BEANS = makeRecipe("000000000002", "rev-beans", "Black bean and pepper rice bowls");
const BEEF = makeRecipe("000000000003", "rev-stew", "Beef and tomato vegetable stew", { ingredients: ing("Beef, chuck, lean", "ref-beef", 301, 540, 40, 36, 20) });
const BLOCKED = (id: string, rev: string, name: string, code: "policy_block" | "policy_unknown" | "avoid_list", msg: string) =>
  makeRecipe(id, rev, name, { eligibility: { status: code === "policy_unknown" ? "unknown" : "blocked", reasons: [{ code, message: msg }] },
    ruleMark: { verdict: code === "policy_unknown" ? "unknown" : "blocked", reason: msg } });
const macros = { kcal: 540, protein: 30, carbs: 68, fat: 14 };
const meal3: ResolvedSlot = {
  slot: "meal-3", label: "Meal 3", time: "13:30", eaten: false, macros,
  meal: { id: "recipe:rev-oats", name: OATS.name, slot: "meal-3", prepMinutes: 10, tags: [],
    components: [{ name: OATS.name, qty: 1, unit: "whole", role: "free", macros }], macros },
  components: [{ name: OATS.name, qty: 1, unit: "whole", role: "free", macros }],
};
type MountOver = {
  slot?: ResolvedSlot; date?: string; foods?: Record<string, Food>;
  onSelect?: (o: import("@/lib/today/swap-alternatives").SwapAlternative) => Promise<void>;
};
const mount = (over: MountOver = {}) =>
  render(<MealSwapSheet slot={over.slot ?? meal3} date={over.date ?? "2026-12-13"} target={target} foods={over.foods ?? {}}
    currentOverride={false} onSelect={over.onSelect ?? (async () => {})} onReset={async () => {}} onEdit={() => {}} onClose={() => {}} />);
const openBeanBowl = async () => { mount(); fireEvent.click(await fbtn(/Black bean and pepper rice bowls/)); return screen.findByRole("group", { name: BEANS.name }); };

beforeEach(async () => {
  await resetTestAccount();
  mocked.loadEligible.mockReset().mockResolvedValue(new Set<string>());
  mocked.listRecipes.mockReset().mockResolvedValue([]); mocked.allRows.mockReset().mockResolvedValue([]); mocked.favoriteMealSlots.mockReset().mockResolvedValue({});
  Object.assign(mocked.recipeAccess, { enabled: true, loading: false, unavailable: false }); mocked.recipeAccess.retry.mockReset();
  mocked.searchCatalogRecipes.mockReset().mockResolvedValue({ recipes: [OATS, BEANS, BEEF], count: 3, limitations: [], ruleFlags: [] });
  mocked.previewRecipePlan.mockReset().mockResolvedValue({
    previewId: "preview-1", recipe: { recipeId: BEANS.recipeId, revisionId: BEANS.revisionId, name: BEANS.name },
    servingFraction: 1.08, exactFitAvailable: true, approximateFitAvailable: true, ingredientSnapshot: [], nutritionSnapshot: {},
    mealTarget: target, gap: {}, evidenceIssues: [], ruleMark: null, ruleFlags: [],
  });
  mocked.acceptRecipePlan.mockReset().mockResolvedValue({
    id: "sel-1", localDate: "2026-12-13", slotId: "meal-3", recipeId: BEANS.recipeId, recipeRevisionId: BEANS.revisionId,
    recipeName: BEANS.name, servingFraction: 1.08, ingredientSnapshot: [], nutritionSnapshot: {}, ruleMark: null,
  });
});
afterEach(() => { cleanup(); localStorage.clear(); });

describe("JA-005: MealSwapSheet admitted meal and recipe alternatives", () => {
  it("swaps eligible catalog recipes via recipe plan path and hides current meal", async () => {
    const onSelect = vi.fn().mockResolvedValue(undefined), acceptedEvent = vi.fn();
    window.addEventListener("recipe-plan-accepted", acceptedEvent);
    try {
      mount({ onSelect });
      const b = await fbtn(/Black bean and pepper rice bowls/);
      expect(btn(/Beef and tomato vegetable stew/)).toBeTruthy();
      expect(qbtn(/Banana yogurt overnight oats/)).toBeNull(); expect(qtxt(/No close matches/i)).toBeNull();
      fireEvent.click(b);
      const card = await screen.findByRole("group", { name: BEANS.name });
      expect(card.textContent).toContain("Black beans, cooked"); click("Swap to this", card);
      await waitFor(() => expect(mocked.previewRecipePlan).toHaveBeenCalledWith(BEANS.recipeId, "2026-12-13", "meal-3", 1.0769));
      await waitFor(() => expect(mocked.acceptRecipePlan).toHaveBeenCalledTimes(1));
      expect(acceptedEvent).toHaveBeenCalledTimes(1); expect(onSelect).not.toHaveBeenCalled();
      expect(await screen.findByText("Swapped", { selector: '[role="status"]' })).toBeTruthy();
    } finally { window.removeEventListener("recipe-plan-accepted", acceptedEvent); }
  });

  it("excludes Avoid, allergy, unverified rules, and missing-nutrition recipes and shows plain empty/off/eaten states", async () => {
    mocked.searchCatalogRecipes.mockResolvedValueOnce({
      recipes: [
        BLOCKED("000000000007", "rev-pork", "Pork rice bowl", "avoid_list", "Pork is on your Avoid list."),
        BLOCKED("000000000004", "rev-peanut", "Peanut sesame noodles", "policy_block", "Contains peanut."),
        BLOCKED("000000000005", "rev-curry", "Unverified sauce curry", "policy_unknown", "Cannot check peanut."),
        makeRecipe("000000000006", "rev-inc", "Unknown protein salad", {
          nutritionPerServing: { kcal: nutrient(450), protein: nutrient(null, "unknown"), carbs: nutrient(45), fat: nutrient(15) },
        }), BEEF, BEANS,
      ], count: 6, limitations: [], ruleFlags: [],
    });
    mount({ foods: { "avoid-beef": { id: "avoid-beef", name: "Beef", role: "protein", unit: "g",
      perUnit: { protein: 26, carbs: 0, fat: 8 }, status: "avoid", updatedAt: "2026-12-13T00:00:00Z" } } });
    await fbtn(/Black bean and pepper rice bowls/);
    for (const bad of [/Pork rice bowl/, /Beef and tomato/, /Peanut sesame/, /Unverified sauce/, /Unknown protein/]) expect(qtxt(bad)).toBeNull();
    cleanup();
    mocked.searchCatalogRecipes.mockClear();
    mocked.recipeAccess.enabled = false; mount();
    await ftxt(/haven’t added any foods/i); expect(mocked.searchCatalogRecipes).not.toHaveBeenCalled();
    expect(screen.getByRole("link", { name: /Add foods/i }).getAttribute("href")).toBe("/foods"); expect(btn("Edit this meal")).toBeTruthy();
    cleanup();
    mocked.recipeAccess.enabled = true;
    mocked.searchCatalogRecipes.mockResolvedValueOnce({ recipes: [], count: 0, limitations: ["Some recipes conflict with your Avoid list or food rules."], ruleFlags: [] });
    mount(); await ftxt(/Some recipes conflict with your Avoid list or food rules/i);
    expect(screen.getByRole("link", { name: /Review food rules/i }).getAttribute("href")).toBe("/foods#avoids");
    cleanup();
    const onSelect = vi.fn().mockResolvedValue(undefined);
    mount({ slot: { ...meal3, eaten: true }, onSelect }); await ftxt(/already marked eaten/i);
    expect(qbtn(/Black bean/)).toBeNull(); expect(mocked.previewRecipePlan).not.toHaveBeenCalled(); expect(onSelect).not.toHaveBeenCalled();
  });

  it("says why a halal or kosher person may have nothing to swap in", async () => {
    saveStore({ ...loadStore(), settings: { ...defaultSettings(), dietPrefs: { flags: ["halal"] } } });
    mocked.recipeAccess.enabled = false; mount();
    await ftxt(/haven’t added any foods/i);
    expect(screen.getByText(/can’t confirm halal or kosher/)).toBeTruthy();
    localStorage.clear();
  });

  it("fails closed on read failures/stale marks, honors local Avoid, reports refused swaps, and flags estimates", async () => {
    mocked.searchCatalogRecipes
      .mockRejectedValueOnce(new Error("Recipe search is unavailable right now. Try again shortly."))
      .mockResolvedValueOnce({
        recipes: [{ ...BEANS, ruleMarkRulesKey: UNJUDGED_RECIPE_RULES }],
        count: 1,
        limitations: ["This recipe could not be checked against your current food rules."],
      })
      .mockResolvedValueOnce({ recipes: [BEANS], count: 1, limitations: [], ruleFlags: [] });
    mount(); await alertEl(); expect(qbtn(/Black bean/)).toBeNull();
    click("Try again"); await ftxt(/could not be checked against your current food rules/i); expect(qbtn(/Black bean/)).toBeNull();
    click("Try again"); await fbtn(/Black bean and pepper rice bowls/);
    cleanup();
    mocked.loadEligible.mockRejectedValueOnce(new Error("Couldn’t check your food rules. Try again."));
    mount(); await ftxt("Couldn’t check your food rules. Try again."); expect(qbtn(/Black bean/)).toBeNull(); expect(btn("Try again")).toBeTruthy();
    cleanup();
    mocked.recipeAccess.enabled = false;
    const rawOpen = openInputsFor(COHORTS.find((r) => r.id === "open-control")!), nowIso = new Date().toISOString();
    const open = { ...rawOpen, computedAt: nowIso, evidence: { ...rawOpen.evidence, computedAt: nowIso } };
    mocked.loadEligible.mockResolvedValue(Object.assign(new Set<string>(Object.keys(open.foods)), {
      marks: new Map(), rulesKey: foodRulesKey({ dietPrefs: { flags: [] } } as never),
      epoch: foodRulesEpoch(), revoked: false, open, meals: open.evidence,
    }) as VerifiedEligibleSet);
    const v = mount({ date: "2026-12-03" });
    const firstCards = await fbtns(/calories/), firstText = firstCards[0].closest("[data-recipe-card]")!.textContent ?? "";
    const firstProtein = Object.values(open.foods).find((f) => f.role === "protein" && firstText.toLowerCase().includes(f.name.split(",")[0].toLowerCase()))!;
    expect(firstProtein).toBeDefined(); v.unmount();
    mount({ date: "2026-12-03", foods: { "local-avoid": { ...firstProtein, id: "local-avoid", status: "avoid" } } });
    const avoided = firstProtein.name.split(",")[0].trim().toLowerCase();
    for (const b of await fbtns(/calories/)) expect(b.closest("[data-recipe-card]")!.textContent?.toLowerCase()).not.toContain(avoided);
    cleanup();
    mocked.recipeAccess.enabled = true; mocked.loadEligible.mockResolvedValue(new Set<string>());
    mocked.previewRecipePlan.mockRejectedValue(new Error("Your last change to this day hasn’t saved yet."));
    click("Swap to this", await openBeanBowl()); await ftxt(/last change to this day hasn’t saved yet/i);
    expect(mocked.acceptRecipePlan).not.toHaveBeenCalled();
    cleanup(); expect((await openBeanBowl()).textContent).not.toMatch(/estimated nutrition/i);
    cleanup(); mocked.searchCatalogRecipes.mockResolvedValue({
      recipes: [{ ...BEANS, nutritionPerServing: { ...BEANS.nutritionPerServing, fat: nutrient(16, "estimated") } }], count: 1, limitations: [], ruleFlags: [],
    });
    expect((await openBeanBowl()).textContent).toMatch(/estimated nutrition/i);
  });
});
