// @vitest-environment jsdom
/** W13-F5 A3: an Avoid from a recipe with no connection is kept, and the words say it will sync. */
import "fake-indexeddb/auto";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { RecipeCandidate } from "@/lib/recipe-catalog/types";
import { resetTestAccount } from "@/tests/helpers/account";

vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({
  rpc: async () => { throw new TypeError("offline"); } }) }));
const { default: RecipeDetails } = await import("@/components/RecipeDetails");

const known = (value: number) => ({ value, status: "known" as const, sourceRevisionId: 1 });
const recipe = {
  sourceKind: "shared", recipeId: "r1", revisionId: "v1", publicationState: "published", withdrawalReason: null,
  name: "Beef lasagna", cuisine: "Italian", dishTags: [], activeMinutes: 20, totalMinutes: 35, effort: "standard",
  servings: 4, yieldGrams: null, yieldStatus: "unknown", minServingFraction: 0.5, maxServingFraction: 2,
  ingredients: [{ seq: 1, name: "Beef", foodRefId: "f1", catalogFoodRevisionId: 1, quantity: 500, unit: "g", grams: 500,
    state: "raw", required: true, purchaseGrams: 500, purchaseConversionStatus: "known",
    nutrition: { kcal: known(1000), protein: known(100), carbs: known(0), fat: known(60) }, allergenEvidence: {} }],
  steps: [{ seq: 1, text: "Bake." }],
  nutritionPerServing: { kcal: known(520), protein: known(38), carbs: known(40), fat: known(20) },
  source: { author: "HF kitchen", sourceUrl: "https://example.org/r", rightsKind: "original", rightsRecord: "o",
    sourceRevision: "1", kitchenTested: false },
  eligibility: { status: "eligible", reasons: [] },
} as unknown as RecipeCandidate;

beforeEach(async () => { await resetTestAccount(); });
afterEach(cleanup);

it("an Avoid that is only queued yet says it is on this phone and will sync", async () => {
  render(<RecipeDetails recipe={recipe} />);
  fireEvent.click(screen.getByRole("button", { name: "More for Beef" }));
  await act(async () => { fireEvent.click(await screen.findByRole("button", { name: "Avoid Beef" })); });
  await waitFor(() => expect(screen.getByRole("status").textContent)
    .toBe("Beef is on Avoid on this phone and will sync. Then search again for updated results."));
});
