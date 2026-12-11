// @vitest-environment jsdom
/** Phase 20 1b R4 on screen: the chips search at once, combine, and the price chip needs a USD cost. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { TEST_USER } from "@/tests/helpers/account";

type Row = { name: string; cost?: object };
const catalog = vi.hoisted(() => ({
  search: vi.fn(async (..._args: unknown[]) => ({ recipes: [] as Row[], count: 0, limitations: [] as string[] })),
}));
vi.mock("@/lib/recipe-catalog-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/recipe-catalog-client")>();
  return { ...actual, searchCatalogRecipes: catalog.search, getCatalogRecipe: vi.fn() };
});
vi.mock("@/components/CatalogRecipeResults", () => ({
  default: ({ recipes }: { recipes: Row[] }) =>
    <ul aria-label="Recipe results">{recipes.map((recipe) => <li key={recipe.name}>{recipe.name}</li>)}</ul>,
}));
const { default: RecipeDiscovery } = await import("./RecipeDiscovery");

const usd = (perServing: number) => ({ status: "priced", perServing, wholePackages: null,
  pricedIngredients: 1, requiredIngredients: 1, currency: "USD" });
beforeEach(() => { unbindAccount(); bindAccount(TEST_USER); catalog.search.mockClear(); });
afterEach(() => { cleanup(); });
const settle = () => act(async () => {});
const chip = (name: string) => screen.getByRole("button", { name });
const lastSearch = () => catalog.search.mock.calls.at(-1)![0];

describe("recipe filter chips (R4)", () => {
  it("searches at once on a tap and combines chips with a cuisine", async () => {
    render(<RecipeDiscovery />);
    fireEvent.click(chip("≤ 15 min")); await settle();
    expect(lastSearch()).toMatchObject({ query: "", maxMinutes: 15, limit: 3 });
    fireEvent.click(chip("No cook")); await settle();
    fireEvent.click(chip("≥ 35 g protein")); await settle();
    fireEvent.click(chip("Italian")); await settle();
    expect(lastSearch()).toMatchObject({ maxMinutes: 15, effort: "none", minProtein: 35, cuisine: "Italian" });
    expect(chip("Italian").getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(chip("Italian")); await settle();
    expect(lastSearch()).not.toHaveProperty("cuisine");
    expect(screen.queryByRole("button", { name: /batch/i })).toBeNull();
  });

  it("hides the price chip when no result carries a cost", async () => {
    catalog.search.mockResolvedValue({ recipes: [{ name: "Stew" }], count: 1, limitations: [] });
    render(<RecipeDiscovery />);
    fireEvent.click(chip("No cook")); await settle();
    expect(screen.getByText("Stew")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Under $4 / serving" })).toBeNull();
  });

  it("shows it with a USD cost and keeps only priced recipes under $4 a serving from the 64 pool", async () => {
    catalog.search.mockResolvedValue({ recipes: [
      { name: "Steak", cost: usd(9) }, { name: "Beans", cost: usd(1.2) }, { name: "Soup" }], count: 3, limitations: [] });
    render(<RecipeDiscovery />);
    fireEvent.click(chip("No cook")); await settle();
    fireEvent.click(chip("Under $4 / serving")); await settle();
    expect(lastSearch()).toMatchObject({ limit: 64, effort: "none" });
    expect(screen.getByText("Beans")).toBeTruthy();
    expect(screen.queryByText("Steak")).toBeNull();
    expect(screen.queryByText("Soup")).toBeNull();
  });
});
