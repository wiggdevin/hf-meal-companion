// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { TEST_USER } from "@/tests/helpers/account";
import { attr, btn, qbtn, qrole, role, tap, typeIn } from "@/tests/helpers/coloc/components/_helpers-b";

type Row = { name: string; cost?: object };
type SearchResult = { recipes: Row[]; count: number; limitations: string[]; exactMatch?: boolean };
const empty = { recipes: [] as Row[], count: 0, limitations: [] as string[] };
const catalog = vi.hoisted(() => ({
  search: vi.fn(async (..._a: unknown[]): Promise<SearchResult> => ({ recipes: [], count: 0, limitations: [] })),
}));
vi.mock("@/lib/recipe-catalog-client", async (orig) => ({
  ...(await orig<typeof import("@/lib/recipe-catalog-client")>()),
  searchCatalogRecipes: catalog.search, getCatalogRecipe: vi.fn(),
}));
vi.mock("@/components/CatalogRecipeResults", () => ({
  default: ({ recipes }: { recipes: Row[] }) =>
    <ul aria-label="Recipe results">{recipes.map((r) => <li key={r.name}>{r.name}</li>)}</ul>,
}));
const { default: RecipeDiscovery } = await import("./RecipeDiscovery");
const { RecipeSearchError } = await import("@/lib/recipe-catalog-client");

beforeEach(() => { unbindAccount(); bindAccount(TEST_USER); catalog.search.mockReset().mockResolvedValue(empty); });
afterEach(cleanup);
const field = () => role("searchbox", "Recipe dish or ingredient") as HTMLInputElement;
const lastSearch = () => catalog.search.mock.calls.at(-1)![0];
const settle = () => act(async () => {});
const tapChip = async (name: string) => { tap(name); await settle(); };
const submit = async (v: string) => { typeIn(field(), v); fireEvent.submit(field().form!); await settle(); };
const usd = (perServing: number) => ({ status: "priced", perServing, wholePackages: null,
  pricedIngredients: 1, requiredIngredients: 1, currency: "USD" });

describe("RecipeDiscovery search, banner, resets, and filter chips", () => {
  it("puts lookup search first with no send button, submits on Enter, and groups filters in one row", async () => {
    const { container } = render(<RecipeDiscovery />);
    const first = container.querySelector("#discover-recipes")!
      .querySelectorAll("input, button, select, textarea, summary, a[href]")[0];
    expect([first, Boolean(field().closest("[data-tier='lookup']")), attr(field(), "enterkeyhint"), qbtn("Search recipes")])
      .toEqual([field(), true, "search", null]);
    await submit("stew");
    expect(catalog.search).toHaveBeenCalledTimes(1);
    expect(catalog.search.mock.calls[0][0]).toMatchObject({ query: "stew" });
    tap("Recipe filters");
    const row = role("textbox", "Cuisine").closest("[data-filter-row]");
    expect([row?.className.includes("grid-cols-3"), row?.contains(role("spinbutton", "Max minutes")),
      row?.contains(screen.getByLabelText("Cooking effort"))]).toEqual([true, true, true]);
  });

  it.each([[false, "pork", true], [true, "bean stew", false], [undefined, "bean stew", false]] as const)(
    "exactMatch=%s shows banner=%s", async (exactMatch, query, shown) => {
      catalog.search.mockResolvedValueOnce({ recipes: [{ name: "Bean stew" }], count: 1, limitations: [], exactMatch });
      render(<RecipeDiscovery />); await submit(query);
      expect([Boolean(screen.queryByText("No exact match, closest recipes")), Boolean(screen.getByText("Bean stew"))])
        .toEqual([shown, true]);
    },
  );

  it("reports empty/conflicting filter results with Reset filters and omits reset when unfiltered", async () => {
    render(<RecipeDiscovery />); tap("Recipe filters");
    const cuisine = role("textbox", "Cuisine") as HTMLInputElement;
    typeIn(cuisine, "Chinese"); typeIn(role("spinbutton", "Max minutes"), "20");
    fireEvent.submit(field().form!); await settle();
    expect(catalog.search.mock.calls[0][0]).toMatchObject({ cuisine: "Chinese", maxMinutes: 20 });
    expect([/No recipes match these filters/.test(role("status").textContent ?? ""), qrole("alert")]).toEqual([true, null]);
    await tapChip("Reset filters");
    expect([cuisine.value, catalog.search.mock.calls.length, catalog.search.mock.calls[1][0]])
      .toEqual(["", 2, { query: "", limit: 3 }]);
    cleanup();
    catalog.search.mockReset().mockResolvedValue(empty).mockRejectedValueOnce(new RecipeSearchError(
      "conflicting_filters", "The cuisine in your search differs from the selected cuisine.",
    ));
    render(<RecipeDiscovery />); tap("Recipe filters"); typeIn(role("textbox", "Cuisine"), "Thai");
    await submit("italian pasta");
    expect(role("alert").textContent).toMatch(/differs from the selected cuisine/);
    await tapChip("Reset filters");
    expect(catalog.search.mock.calls[1][0]).toEqual({ query: "italian pasta", limit: 3 });
    cleanup(); render(<RecipeDiscovery />); await submit("zxqnotfood");
    expect(qbtn("Reset filters")).toBeNull();
  });

  it("combines chips with toggleable cuisine and gates price chip on USD cost", async () => {
    render(<RecipeDiscovery />); await tapChip("≤ 15 min");
    expect(lastSearch()).toMatchObject({ query: "", maxMinutes: 15, limit: 3 });
    for (const name of ["No cook", "≥ 35 g protein", "Italian"]) await tapChip(name);
    expect(lastSearch()).toMatchObject({ maxMinutes: 15, effort: "none", minProtein: 35, cuisine: "Italian" });
    expect(attr(btn("Italian"), "aria-pressed")).toBe("true");
    await tapChip("Italian");
    expect(lastSearch()).not.toHaveProperty("cuisine");
    expect(qbtn(/batch/i)).toBeNull();
    cleanup();
    catalog.search.mockResolvedValue({ recipes: [{ name: "Stew" }], count: 1, limitations: [] });
    render(<RecipeDiscovery />); await tapChip("No cook");
    expect([Boolean(screen.getByText("Stew")), qbtn("Under $4 / serving")]).toEqual([true, null]);
    cleanup();
    catalog.search.mockResolvedValue({
      recipes: [{ name: "Steak", cost: usd(9) }, { name: "Beans", cost: usd(1.2) }, { name: "Soup" }], count: 3, limitations: [],
    });
    render(<RecipeDiscovery />); await tapChip("No cook"); await tapChip("Under $4 / serving");
    expect(lastSearch()).toMatchObject({ limit: 64, effort: "none" });
    expect([Boolean(screen.getByText("Beans")), screen.queryByText("Steak"), screen.queryByText("Soup")]).toEqual([true, null, null]);
  });
});
