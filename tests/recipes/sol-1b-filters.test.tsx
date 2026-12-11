// @vitest-environment jsdom
/** Review findings on the R4 chips (Sol, 2026-12-11): the price chip's availability and the exact-match notice. */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import type { RecipeCandidate } from "@/lib/recipe-catalog/types";
import { priceChipShown } from "@/lib/recipes/filter-chips";
import { recipe } from "./fixture";

const search = vi.hoisted(() => vi.fn());
vi.mock("@/lib/recipe-catalog-client", async (original) => ({
  ...(await original<typeof import("@/lib/recipe-catalog-client")>()),
  searchCatalogRecipes: search, getCatalogRecipe: vi.fn(),
}));
vi.mock("@/components/CatalogRecipeResults", () => ({
  default: ({ recipes }: { recipes: RecipeCandidate[] }) =>
    <ul>{recipes.map((r) => <li key={r.revisionId}>{r.name}</li>)}</ul>,
}));

import RecipeDiscovery from "@/components/RecipeDiscovery";

type Cost = NonNullable<RecipeCandidate["cost"]>;
const cost = (perServing: number | null, status: Cost["status"] = "priced", currency: string | null = "USD"): Cost =>
  ({ status, perServing, wholePackages: null, pricedIngredients: 1, requiredIngredients: 1, currency }) as Cost;
const card = (id: string, name: string, c?: Cost): RecipeCandidate => ({
  ...recipe({ recipeId: id, revisionId: `${id}-v1`, name, dishTags: [] }),
  eligibility: { status: "eligible", reasons: [] }, ...(c ? { cost: c } : {}),
});
const answer = (recipes: RecipeCandidate[], exactMatch = true) => ({ count: recipes.length, limitations: [], recipes, exactMatch });
const CHEAP = "Under $4 / serving";
const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 0)); });
async function searchFor(text: string) {
  const field = screen.getByRole("searchbox", { name: "Recipe dish or ingredient" });
  fireEvent.change(field, { target: { value: text } });
  fireEvent.submit(field.closest("form")!);
  await settle();
}

beforeEach(() => { search.mockReset(); unbindAccount(); bindAccount("11111111-1111-4111-8111-111111111111"); });
afterEach(cleanup);

describe("F1: the price chip needs a usable price", () => {
  it("is not offered for a USD cost that is unknown or partial", () => {
    expect(priceChipShown([{ cost: cost(null, "unknown") }, { cost: cost(2, "partial") }])).toBe(false);
    expect(priceChipShown([{ cost: cost(null, "priced") }])).toBe(false);
    expect(priceChipShown([{ cost: cost(9, "priced", "EUR") }])).toBe(false);
    expect(priceChipShown([{ cost: cost(9) }])).toBe(true);
  });

  it("does not appear when every cost in the answer is unknown", async () => {
    search.mockResolvedValue(answer([card("a", "Bean stew", cost(null, "unknown"))]));
    render(<RecipeDiscovery />);
    await searchFor("stew");
    expect(screen.queryByRole("button", { name: CHEAP })).toBeNull();
  });

  it("clears itself, and stops hiding recipes, once the answer carries no prices", async () => {
    search.mockResolvedValueOnce(answer([card("a", "Bean stew", cost(2)), card("b", "Lentil stew", cost(6))]));
    render(<RecipeDiscovery />);
    await searchFor("stew");
    search.mockResolvedValueOnce(answer([card("a", "Bean stew", cost(2)), card("b", "Lentil stew", cost(6))]));
    fireEvent.click(screen.getByRole("button", { name: CHEAP }));
    await settle();
    expect(screen.getByRole("button", { name: CHEAP }).getAttribute("aria-pressed")).toBe("true");
    // The price book goes off: the next answer has no costs at all.
    search.mockResolvedValueOnce(answer([card("a", "Bean stew"), card("b", "Lentil stew")]));
    fireEvent.submit(screen.getByRole("searchbox", { name: "Recipe dish or ingredient" }).closest("form")!);
    await settle();
    expect(screen.queryByText("Bean stew")).not.toBeNull();
    expect(screen.queryByText("Lentil stew")).not.toBeNull();
    expect(screen.queryByRole("button", { name: CHEAP })).toBeNull();
  });
});

describe("F2: the closest-recipes notice follows the recipes that survive the price chip", () => {
  it("says no exact match when the only exact match costs too much", async () => {
    const pool = [card("c", "Chili", cost(5)), card("r", "Bean rice", cost(2))];
    search.mockResolvedValue(answer(pool, true));
    render(<RecipeDiscovery />);
    await searchFor("chili");
    expect(screen.queryByText("No exact match, closest recipes")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: CHEAP }));
    await settle();
    expect(screen.queryByText("Chili")).toBeNull();
    expect(screen.queryByText("Bean rice")).not.toBeNull();
    expect(screen.queryByText("No exact match, closest recipes")).not.toBeNull();
  });
});
