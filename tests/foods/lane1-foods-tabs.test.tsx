// @vitest-environment jsdom
import { act, cleanup, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CachedRevision } from "@/lib/db/catalog-cache";
import { NOOP } from "./_ui_fixtures";
import { clickBtn, draw, searchBox } from "./_ui_helpers";

const h = vi.hoisted(() => ({
  access: { enabled: true, loading: false, unavailable: false, retry: () => {} },
  readies: [] as ((a: unknown) => void)[], offReady: vi.fn(), backfill: vi.fn(async () => undefined), replace: vi.fn(),
}));
const router = { replace: h.replace, push: vi.fn() };
vi.mock("@/lib/device/account", () => ({
  currentAccountOrNull: () => null, onAccountGone: () => NOOP,
  onAccountReady: (fn: (a: unknown) => void) => { h.readies.push(fn); return h.offReady; },
}));
vi.mock("@/lib/foods/prefs-client", () => ({ backfillFoodPrefs: h.backfill }));
vi.mock("@/lib/store", () => ({ loadStore: () => ({ foods: [] }) }));
vi.mock("@/lib/recipe-access-client", () => ({ useRecipeAccess: () => h.access }));
vi.mock("@/components/EatsView", () => ({ default: () => <div data-testid="eats" /> }));
vi.mock("@/components/AvoidsView", () => ({ default: () => <div data-testid="avoids" /> }));
vi.mock("@/components/ui/PageTitle", () => ({ default: () => null }));
vi.mock("@/lib/recipe-catalog-client", () => ({
  getCatalogRecipe: vi.fn(), searchCatalogRecipes: vi.fn(), RecipeSearchError: class RecipeSearchError extends Error {},
}));
vi.mock("@/components/CatalogRecipeResults", () => ({ default: () => null }));
vi.mock("next/navigation", () => ({ useRouter: () => router, useSearchParams: () => new URLSearchParams(window.location.search) }));
import FoodsTabs from "@/components/FoodsTabs";
import RecipeDiscovery from "@/components/RecipeDiscovery";
const { default: LogFoodPortion, revisionKcalPer100 } = await import("@/components/LogFoodSheet.Portion");
const { default: RecipeFoodSearch } = await import("@/components/RecipeFoodSearch");
const REVISION: CachedRevision = {
  revision_id: 1, catalog_food_id: 2, description: "Fat, beef tallow", brand: null, source: "usda", version_label: "v1",
  per_100g: { energy_kcal: 902, protein: 0, carbohydrate: 0, fat_total: 100 },
  portions: [{ id: 11, description: "1 tbsp", gramWeight: 12.8, isDefault: true },
    { id: 12, description: "1 cup", gramWeight: 205, isDefault: false }],
  cached_at: "2026-10-04T00:00:00.000Z",
};
beforeEach(() => {
  h.access = { enabled: true, loading: false, unavailable: false, retry: NOOP };
  h.readies = []; h.replace.mockClear(); h.backfill.mockClear(); h.offReady.mockClear();
  window.history.replaceState(null, "", "/foods"); Element.prototype.scrollIntoView = vi.fn();
});
afterEach(cleanup);

it("backfills per account, re-scrolls same-tab hashchanges, and forwards #shopping to /shop", () => {
  const { unmount } = draw(<FoodsTabs />); expect(h.backfill).not.toHaveBeenCalled();
  act(() => h.readies.forEach((f) => f({ epoch: 1 }))); act(() => h.readies.forEach((f) => f({ epoch: 2 })));
  expect(h.backfill).toHaveBeenCalledTimes(2); unmount(); expect(h.offReady).toHaveBeenCalled();
  document.body.insertAdjacentHTML("beforeend", '<div id="recipes"></div>');
  window.history.replaceState(null, "", "#recipes"); draw(<FoodsTabs />);
  const spy = Element.prototype.scrollIntoView as ReturnType<typeof vi.fn>; spy.mockClear();
  window.history.replaceState(null, "", "#discover-recipes");
  document.body.insertAdjacentHTML("beforeend", '<div id="discover-recipes"></div>');
  act(() => { window.dispatchEvent(new HashChangeEvent("hashchange")); }); expect(spy).toHaveBeenCalledTimes(1);
  window.history.replaceState(null, "", "/foods?from=plan#shopping"); draw(<FoodsTabs />);
  expect(h.replace.mock.calls).toEqual([["/shop?from=plan"]]); h.replace.mockClear();
  window.history.replaceState(null, "", "/foods"); draw(<FoodsTabs />); expect(h.replace).not.toHaveBeenCalled();
  window.history.replaceState(null, "", "/foods#shopping");
  act(() => { window.dispatchEvent(new HashChangeEvent("hashchange")); });
  expect([h.replace.mock.calls, screen.queryByRole("tab", { name: "Shopping" })]).toEqual([[["/shop"]], null]);
});
it("keeps recipe filters in 3 columns, labels portion pills, resolves kcal/100g, and uses lookup field", () => {
  draw(<RecipeDiscovery />); clickBtn("Recipe filters");
  const cuisine = screen.getByLabelText("Cuisine"), row = cuisine.closest("div.grid");
  expect([!!row, screen.getByLabelText("Max minutes").closest("div.grid") === row,
    screen.getByRole("combobox", { name: "Cooking effort" }).closest("div.grid") === row,
    row?.classList.contains("grid-cols-3"), cuisine.closest("label")?.classList.contains("col-span-2")])
    .toEqual([true, true, true, true, false]);
  draw(<LogFoodPortion revision={REVISION} portion={REVISION.portions[0]} qty={1} grams={12.8} gramsText="12.8"
    mode="food" canCommit onPortion={NOOP} onQty={NOOP} onGramsText={NOOP} onConfirm={NOOP} onBack={NOOP} onClose={NOOP} />);
  expect([screen.getByRole("button", { name: "1 tbsp · 13 g · 115 kcal" }) !== null,
    screen.getByRole("button", { name: "1 cup · 205 g · 1849 kcal" }) !== null]).toEqual([true, true]);
  expect([revisionKcalPer100(REVISION), revisionKcalPer100({ ...REVISION, kcalPer100g: 900 } as CachedRevision),
    revisionKcalPer100({ ...REVISION, per_100g: { energy_kcal_calc: 880 } }), revisionKcalPer100({ ...REVISION, per_100g: {} })])
    .toEqual([902, 900, 880, null]);
  draw(<RecipeFoodSearch query="peanut butter" mine={{}} onQuery={NOOP} onPick={NOOP} />);
  expect(searchBox().closest("[data-tier='lookup']")).toBeTruthy();
});
