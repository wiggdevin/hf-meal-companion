// @vitest-environment jsdom
/**
 * 2a R6: while swaps apply on an open carousel card, its calories, protein and fit come from the
 * swapped estimate, never the published figures; a figure that cannot be estimated is hidden, and
 * the fit is recomputed from the estimate (none when it is unknown). RecipeDetails is stubbed to
 * drive its onSwapsActive callback; tests/recipes/swap-view.test.tsx covers what the real one sends.
 */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import type { RecipeCandidate } from "@/lib/recipe-catalog/types";
import type { ServingMacros } from "@/lib/recipes/swap-contract";

const search = vi.hoisted(() => vi.fn());
vi.mock("@/lib/recipe-catalog-client", async (original) => ({
  ...(await original<typeof import("@/lib/recipe-catalog-client")>()), searchCatalogRecipes: search,
}));
vi.mock("@/lib/recipe-plan-client", () => ({ previewRecipePlan: vi.fn(), acceptRecipePlan: vi.fn() }));
vi.mock("@/components/RecipeDetails", () => ({
  default: ({ onSwapsActive }: { onSwapsActive?: (active: boolean, serving: ServingMacros) => void }) => <div>
    <button type="button" onClick={() => onSwapsActive?.(true, { kcal: 610, protein: 30, carbs: 40, fat: 20 })}>Swap known</button>
    <button type="button" onClick={() => onSwapsActive?.(true, { kcal: null, protein: null, carbs: 40, fat: 20 })}>Swap unknown</button>
    <button type="button" onClick={() => onSwapsActive?.(false, { kcal: 520, protein: 38, carbs: 40, fat: 20 })}>Reset</button>
  </div>,
}));

import RecipeCarousel from "@/components/recipes-hub/RecipeCarousel";

const known = (value: number) => ({ value, status: "known" as const, sourceRevisionId: 1 });
const lasagna: RecipeCandidate = {
  sourceKind: "shared", recipeId: "id-lasagna", revisionId: "rev-lasagna", publicationState: "published",
  withdrawalReason: null, name: "Beef lasagna", cuisine: "Italian", dishTags: [], activeMinutes: 20, totalMinutes: 35,
  effort: "standard", servings: 4, yieldGrams: null, yieldStatus: "unknown", minServingFraction: 0.5, maxServingFraction: 2,
  ingredients: [{ seq: 1, name: "Beef", foodRefId: "f1", catalogFoodRevisionId: 1, quantity: 500, unit: "g", grams: 500,
    state: "raw", required: true, purchaseGrams: 500, purchaseConversionStatus: "known",
    nutrition: { kcal: known(1000), protein: known(100), carbs: known(0), fat: known(60) }, allergenEvidence: {} }],
  steps: [{ seq: 1, text: "Brown the beef." }],
  nutritionPerServing: { kcal: known(520), protein: known(38), carbs: known(40), fat: known(20) },
  source: { author: "HF kitchen", sourceUrl: null, rightsKind: "original", rightsRecord: "o", sourceRevision: "1", kitchenTested: false },
  eligibility: { status: "eligible", reasons: [] },
};

beforeEach(() => {
  unbindAccount();
  bindAccount("11111111-1111-4111-8111-111111111111");
  search.mockReset().mockResolvedValue({ recipes: [lasagna], count: 1, limitations: [] });
});
afterEach(() => { cleanup(); unbindAccount(); });

async function openCard() {
  render(<RecipeCarousel remaining={{ kcal: 600, protein: 50, carbs: 60, fat: 20 }} date="2026-10-03" />);
  const carousel = await screen.findByRole("region", { name: "Recipe catalog" });
  fireEvent.click(within(carousel).getByRole("button", { expanded: false }));
  await screen.findByRole("button", { name: "Swap known" });
  return () => carousel.querySelector("[data-recipe-card]") as HTMLElement;
}

describe("an open carousel card while swaps apply", () => {
  it("shows the swapped kcal and protein and a fit recomputed from them; Reset restores the published ones", async () => {
    const card = await openCard();
    expect(card().querySelector(".kcal")?.textContent).toBe("520");
    expect(card().querySelector('[data-fit="fits"]')?.textContent).toBe("Fits today");
    fireEvent.click(screen.getByRole("button", { name: "Swap known" }));
    expect(card().querySelector(".kcal")?.textContent).toBe("610");
    expect(card().querySelector(".macro-ink-protein")?.textContent).toBe("30g");
    expect(card().querySelector('[data-fit="fits"]')).toBeNull();
    expect(card().querySelector('[data-fit="over"]')?.textContent).toBe("~10 kcal over");
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(card().querySelector(".kcal")?.textContent).toBe("520");
    expect(card().querySelector(".macro-ink-protein")?.textContent).toBe("38g");
    expect(card().querySelector('[data-fit="fits"]')?.textContent).toBe("Fits today");
  });

  it("hides a figure it cannot estimate and the fit, never showing the published one", async () => {
    const card = await openCard();
    fireEvent.click(screen.getByRole("button", { name: "Swap unknown" }));
    expect(card().querySelector(".kcal")).toBeNull();
    expect(card().querySelector(".macro-ink-protein")).toBeNull();
    expect(card().textContent).not.toMatch(/520|38g/);
    expect(card().querySelector("[data-fit]")).toBeNull();
  });
});
