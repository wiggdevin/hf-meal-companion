// @vitest-environment jsdom
/** R4 price chip availability, closest-recipes notice (Sol 1b), and Foods/Recipes route shell. */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import type { RecipeCandidate } from "@/lib/recipe-catalog/types";
import { priceChipShown } from "@/lib/recipes/filter-chips";
import { btn, qBtn, qTxt, tap } from "./_dom";
import { cand } from "./_support";

const search = vi.hoisted(() => vi.fn());
vi.mock("@/lib/recipe-catalog-client", async (orig) => ({
  ...(await orig<typeof import("@/lib/recipe-catalog-client")>()), searchCatalogRecipes: search, getCatalogRecipe: vi.fn() }));
vi.mock("@/components/CatalogRecipeResults", () => ({
  default: ({ recipes }: { recipes: RecipeCandidate[] }) => <ul>{recipes.map((r) => <li key={r.revisionId}>{r.name}</li>)}</ul> }));
vi.mock("@/components/FoodsTabs", () => ({ default: () => <div data-testid="foods-tabs" /> }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
import { redirect } from "next/navigation";
import FoodsPage from "@/app/foods/page";
import RecipesPage from "@/app/recipes/page";
import RecipeDiscovery from "@/components/RecipeDiscovery";

type Cost = NonNullable<RecipeCandidate["cost"]>;
const cost = (perServing: number | null, status: Cost["status"] = "priced", currency: string | null = "USD"): Cost =>
  ({ status, perServing, wholePackages: null, pricedIngredients: 1, requiredIngredients: 1, currency }) as Cost;
const card = (id: string, name: string, c?: Cost): RecipeCandidate =>
  ({ ...cand({ recipeId: id, revisionId: `${id}-v1`, name, dishTags: [] }), ...(c ? { cost: c } : {}) });
const ans = (recipes: RecipeCandidate[], exactMatch = true) => ({ count: recipes.length, limitations: [], recipes, exactMatch });
const CHEAP = "Under $4 / serving";
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const field = () => screen.getByRole("searchbox", { name: "Recipe dish or ingredient" });
const searchFor = async (t: string) => { fireEvent.change(field(), { target: { value: t } });
  fireEvent.submit(field().closest("form")!); await settle(); };
beforeEach(() => { search.mockReset(); unbindAccount(); bindAccount("11111111-1111-4111-8111-111111111111"); });
afterEach(cleanup);

it("gates price chip on usable USD prices, clears notice/filter properly, and renders Foods/Recipes routes", async () => {
  expect([priceChipShown([{ cost: cost(null, "unknown") }, { cost: cost(2, "partial") }]),
    priceChipShown([{ cost: cost(null, "priced") }]), priceChipShown([{ cost: cost(9, "priced", "EUR") }]),
    priceChipShown([{ cost: cost(9) }])]).toEqual([false, false, false, true]);
  search.mockResolvedValue(ans([card("a", "Bean stew", cost(null, "unknown"))]));
  render(<RecipeDiscovery />); await searchFor("stew"); expect(qBtn(CHEAP)).toBeNull(); cleanup();

  search.mockResolvedValueOnce(ans([card("a", "Bean stew", cost(2)), card("b", "Lentil stew", cost(6))]));
  render(<RecipeDiscovery />); await searchFor("stew");
  search.mockResolvedValueOnce(ans([card("a", "Bean stew", cost(2)), card("b", "Lentil stew", cost(6))]));
  tap(CHEAP); await settle(); expect(btn(CHEAP).getAttribute("aria-pressed")).toBe("true");
  search.mockResolvedValueOnce(ans([card("a", "Bean stew"), card("b", "Lentil stew")]));
  fireEvent.submit(field().closest("form")!); await settle();
  expect([qTxt("Bean stew") !== null, qTxt("Lentil stew") !== null, qBtn(CHEAP)]).toEqual([true, true, null]); cleanup();

  search.mockResolvedValue(ans([card("c", "Chili", cost(5)), card("r", "Bean rice", cost(2))], true));
  render(<RecipeDiscovery />); await searchFor("chili");
  expect(qTxt("No exact match, closest recipes")).toBeNull();
  tap(CHEAP); await settle();
  expect([qTxt("Chili"), qTxt("Bean rice") !== null, qTxt("No exact match, closest recipes") !== null])
    .toEqual([null, true, true]);
  expect(renderToStaticMarkup(<FoodsPage />)).toContain('data-testid="foods-tabs"');
  RecipesPage(); expect(redirect).toHaveBeenCalledWith("/foods#recipes");
});
