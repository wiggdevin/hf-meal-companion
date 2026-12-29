// @vitest-environment jsdom
/** 2a R6: while swaps apply on an open carousel card, figures and fit come from the swapped estimate. */
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { defaultSettings, loadStore, saveStore } from "@/lib/store";
import type { ServingMacros } from "@/lib/recipes/swap-contract";
import { ACCOUNT, click, known, makeIngredient, makeList, makeRecipe } from "./_fixtures";

const search = vi.hoisted(() => vi.fn());
vi.mock("@/lib/recipe-catalog-client", async (orig) => ({
  ...(await orig<typeof import("@/lib/recipe-catalog-client")>()), searchCatalogRecipes: search }));
vi.mock("@/lib/recipe-plan-client", () => ({ previewRecipePlan: vi.fn(), acceptRecipePlan: vi.fn() }));
vi.mock("@/components/RecipeDetails", () => ({
  default: ({ onSwapsActive }: { onSwapsActive?: (active: boolean, serving: ServingMacros) => void }) => <div>
    <button type="button" onClick={() => onSwapsActive?.(true, { kcal: 610, protein: 30, carbs: 40, fat: 20 })}>Swap known</button>
    <button type="button" onClick={() => onSwapsActive?.(true, { kcal: null, protein: null, carbs: 40, fat: 20 })}>Swap unknown</button>
    <button type="button" onClick={() => onSwapsActive?.(false, { kcal: 520, protein: 38, carbs: 40, fat: 20 })}>Reset</button>
  </div>,
}));
import RecipeCarousel from "@/components/recipes-hub/RecipeCarousel";

const lasagna = makeRecipe("Beef lasagna", {
  cuisine: "Italian", totalMinutes: 35, servings: 4, steps: [{ seq: 1, text: "Brown the beef." }],
  ingredients: [makeIngredient(1, "Beef", { quantity: 500, grams: 500, purchaseGrams: 500,
    nutrition: { kcal: known(1000), protein: known(100), carbs: known(0), fat: known(60) } })],
  nutritionPerServing: { kcal: known(520), protein: known(38), carbs: known(40), fat: known(20) },
});
beforeEach(() => { unbindAccount(); bindAccount(ACCOUNT); search.mockReset().mockResolvedValue(makeList(lasagna)); });
afterEach(() => { cleanup(); unbindAccount(); });
async function openCard() {
  render(<RecipeCarousel remaining={{ kcal: 600, protein: 50, carbs: 60, fat: 20 }} date="2026-10-03" />);
  const c = await screen.findByRole("region", { name: "Recipe catalog" });
  click(within(c).getByRole("button", { expanded: false })); await screen.findByRole("button", { name: "Swap known" });
  return () => c.querySelector("[data-recipe-card]") as HTMLElement;
}
describe("an open carousel card while swaps apply", () => {
  it("shows swapped kcal/protein and recomputed fit; Reset restores published values", async () => {
    const card = await openCard();
    const read = () => [card().querySelector(".kcal")?.textContent, card().querySelector(".macro-ink-protein")?.textContent,
      card().querySelector('[data-fit="fits"]')?.textContent ?? null, card().querySelector('[data-fit="over"]')?.textContent ?? null];
    expect(read()).toEqual(["520", "38g", "Fits today", null]);
    click("Swap known"); expect(read()).toEqual(["610", "30g", null, "~10 kcal over"]);
    click("Reset"); expect(read()).toEqual(["520", "38g", "Fits today", null]);
  });
  it("hides unknown figures and fit, never showing the published ones", async () => {
    const card = await openCard(); click("Swap unknown");
    expect([card().querySelector(".kcal"), card().querySelector(".macro-ink-protein"), card().querySelector("[data-fit]")])
      .toEqual([null, null, null]);
    expect(card().textContent).not.toMatch(/520|38g/);
  });
});

it("says why a halal or kosher person may see no catalog recipe", async () => {
  saveStore({ ...loadStore(), settings: { ...defaultSettings(), dietPrefs: { flags: ["halal"] } } });
  search.mockResolvedValue(makeList());
  render(<RecipeCarousel remaining={null} date="2026-10-03" />);
  await screen.findByText("No catalog recipes fit your food rules yet.");
  expect(screen.getByText(/can’t confirm halal or kosher/)).toBeTruthy();
  localStorage.clear();
});
