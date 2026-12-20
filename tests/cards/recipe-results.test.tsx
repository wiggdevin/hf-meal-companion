// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import RecipeResults from "@/components/RecipeResults";
import { canFit } from "@/components/RecipeResultCard";
import type { RecipeCandidate } from "@/lib/recipe-catalog/types";
import { pilotRecipes } from "@/lib/recipe-catalog/pilot";
import { btn, clickBtn, has, remount } from "./_kit";

const known = (value: number) => ({ value, status: "known" as const, sourceRevisionId: 1 });
const recipe = (over: Partial<RecipeCandidate> = {}): RecipeCandidate => ({
  sourceKind: "shared", recipeId: "r1", revisionId: "v1", publicationState: "published", withdrawalReason: null,
  name: "Bean stew", cuisine: "Home", dishTags: ["stew"], activeMinutes: 15, totalMinutes: 40, effort: "standard",
  servings: 3, yieldGrams: 900, yieldStatus: "known", minServingFraction: 0.5, maxServingFraction: 2,
  ingredients: [{ seq: 1, name: "Beans", foodRefId: "f1", catalogFoodRevisionId: 1, quantity: 300, unit: "g", grams: 300,
    state: "raw", required: true, purchaseGrams: 300, purchaseConversionStatus: "known",
    nutrition: { kcal: known(900), protein: known(60), carbs: known(120), fat: known(15) }, allergenEvidence: {} }],
  steps: [{ seq: 1, text: "Simmer the beans." }],
  nutritionPerServing: { kcal: known(300), protein: known(20), carbs: known(40), fat: known(5) },
  source: { author: "HF kitchen", sourceUrl: null, rightsKind: "original", rightsRecord: "original-1", sourceRevision: "1", kitchenTested: false },
  eligibility: { status: "eligible", reasons: [] }, ...over,
});
const expand = () => clickBtn(/Bean stew/);
afterEach(cleanup);
beforeEach(() => sessionStorage.clear());

describe("RecipeResultCard", () => {
  it("opens full details, persists expansion, and ignores incompatible saved state", () => {
    expect(canFit({ ...pilotRecipes()[0], eligibility: { status: "eligible", reasons: [] } })).toBe(true);
    const actions = { onFit: vi.fn() };
    const view = render(<RecipeResults recipes={[recipe()]} actions={actions} persistenceKey="account:block" />);
    const b = btn(/Bean stew/); expect(b.getAttribute("aria-expanded")).toBe("false");
    fireEvent.keyDown(b, { key: "Enter" }); fireEvent.click(b);
    expect(b.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("Simmer the beans.")).toBeTruthy();
    has(document.querySelector('[data-ingredient="Beans"]')!.textContent!, [/Beans.*300 g|300 g.*Beans/]);
    expect(actions.onFit).not.toHaveBeenCalled();
    view.unmount(); render(<RecipeResults recipes={[recipe()]} persistenceKey="account:block" />);
    expect(screen.getByText("Simmer the beans.")).toBeTruthy();
    sessionStorage.setItem("recipe-expanded:account:block", "{}");
    remount(<RecipeResults recipes={[recipe()]} persistenceKey="account:block" />);
    expect(btn(/Bean stew/).getAttribute("aria-expanded")).toBe("false");
    expand(); expect(btn(/Bean stew/).getAttribute("aria-expanded")).toBe("true");
  });
  it("reports rule issue, allows estimated preview, blocks unknown without zero, and keeps source-only prose out", () => {
    render(<RecipeResults recipes={[recipe({ eligibility: { status: "unknown",
      reasons: [{ code: "allergen_unknown", message: "Cannot check sesame evidence", ingredientSeq: 1 }] } })]} actions={{ onFit: vi.fn() }} />);
    expand(); expect(screen.getByText(/Ingredient 1: Cannot check sesame evidence/)).toBeTruthy();
    expect((btn("Adjust portion") as HTMLButtonElement).disabled).toBe(true);
    const est = recipe({
      nutritionPerServing: {
        kcal: known(300),
        protein: { value: 19, status: "estimated", sourceRevisionId: null, sourceKey: "usda-row" },
        carbs: known(40),
        fat: known(5),
      },
    });
    expect(canFit(est)).toBe(true); remount(<RecipeResults recipes={[est]} actions={{ onFit: vi.fn() }} />); expand();
    has(document.querySelector('[data-macro="protein"]')!.textContent!, [/19.*estimated/]);
    expect(screen.getByText(/Exact fit is unavailable/)).toBeTruthy();
    const unk = recipe({ nutritionPerServing: { kcal: known(300), protein: { value: null, status: "unknown", sourceRevisionId: null }, carbs: known(40), fat: known(5) } });
    expect(canFit(unk)).toBe(false); remount(<RecipeResults recipes={[unk]} actions={{ onFit: vi.fn() }} />); expand();
    has(document.querySelector('[data-macro="protein"]')!.textContent!, ["unknown"], [/\b0\b/]);
    expect((btn("Adjust portion") as HTMLButtonElement).disabled).toBe(true);
    remount(<RecipeResults recipes={[]} limitations={["Cannot check sesame evidence for this dish."]} />);
    expect(screen.getByText("Cannot check sesame evidence for this dish.")).toBeTruthy();
    remount(<RecipeResults recipes={[recipe({
      source: {
        author: "External", sourceUrl: "https://example.org/recipe", rightsKind: "link_only",
        rightsRecord: "link", sourceRevision: "1", kitchenTested: false,
      },
    })]} />);
    expand(); expect(screen.queryByText("Simmer the beans.")).toBeNull();
    expect(screen.getByRole("link", { name: "View source" })).toBeTruthy();
  });
});
