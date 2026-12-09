// @vitest-environment jsdom
/**
 * F-064 in "Add a food": that sheet renders its own search rows, so it applies the same rule as
 * CatalogSearch. A starred food the user can eat moves to the top; a starred food the account's
 * policy blocks keeps its server place.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { __resetScrollLockForTests } from "@/lib/dom/scroll-lock";
import type { FavoriteRow } from "@/lib/favorites";
import type { FoodSearchHit } from "@/lib/server/catalog";
import { TEST_USER } from "@/tests/helpers/account";

const state = vi.hoisted(() => ({
  favorites: [] as FavoriteRow[],
  refs: {} as Record<string, string>,
  hits: [] as FoodSearchHit[],
}));

vi.mock("@/lib/favorites-client", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/favorites-client")>(),
  listFavorites: vi.fn(async () => state.favorites),
}));
vi.mock("@/lib/log-client", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/log-client")>(),
  cachedFoodRef: (key: string) => state.refs[key] ?? null,
}));
vi.mock("@/lib/catalog-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/catalog-client")>();
  return {
    ...actual,
    createSearchController: () => ({
      search: async () => ({ kind: "online", hits: state.hits, queryClass: "generic",
        autoResolve: null, catalogVersion: "test" }),
      cancel: () => undefined,
    }),
  };
});

const { default: AddFoodSheet } = await import("@/components/AddFoodSheet");

function hit(catalogFoodId: number, extra: Partial<FoodSearchHit> = {}): FoodSearchHit {
  return {
    catalogFoodId, revisionId: catalogFoodId * 10, description: `Yogurt plain ${catalogFoodId}`, brand: null,
    source: "fdc_sr_legacy", qualityClass: "analytical", qualityFlags: [],
    prepState: null, score: 0.9, prefStatus: null, policyCategories: [],
    policy: { verdict: "allowed" },
    kcalPer100g: 60, per100g: null, portions: [], defaultPortion: null, ...extra,
  };
}

function order(): string[] {
  return screen.getAllByRole("button").map((b) => b.textContent ?? "")
    .map((text) => /Yogurt plain \d+/.exec(text)?.[0]).filter((name): name is string => !!name);
}

beforeEach(() => {
  unbindAccount(); bindAccount(TEST_USER);
  state.favorites = [];
  state.refs = {};
  state.hits = [hit(1), hit(2, { policy: { verdict: "blocked", reason: "allergen:dairy" } }), hit(3)];
});
afterEach(() => { cleanup(); __resetScrollLockForTests(); });

it("moves a starred allowed food to the top and leaves a starred blocked one in place", async () => {
  state.refs = { "catalog:2": "ref-2", "catalog:3": "ref-3" };
  state.favorites = [
    { kind: "food", id: "ref-2", name: "Yogurt", sort: 1, foodRefId: "ref-2" },
    { kind: "food", id: "ref-3", name: "Yogurt", sort: 2, foodRefId: "ref-3" },
  ];
  render(<AddFoodSheet existing={{}} onAdd={() => undefined} onClose={() => undefined} />);
  fireEvent.change(screen.getByRole("searchbox", { name: "Search foods" }), { target: { value: "yogurt" } });
  await screen.findByText("Yogurt plain 1");
  await waitFor(() => expect(order()).toEqual(["Yogurt plain 3", "Yogurt plain 1", "Yogurt plain 2"]));
});

it("keeps the server order when nothing is starred", async () => {
  render(<AddFoodSheet existing={{}} onAdd={() => undefined} onClose={() => undefined} />);
  fireEvent.change(screen.getByRole("searchbox", { name: "Search foods" }), { target: { value: "yogurt" } });
  await screen.findByText("Yogurt plain 1");
  expect(order()).toEqual(["Yogurt plain 1", "Yogurt plain 2", "Yogurt plain 3"]);
});
