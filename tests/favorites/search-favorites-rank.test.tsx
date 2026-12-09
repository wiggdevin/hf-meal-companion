// @vitest-environment jsdom
/**
 * F-064 acceptance (docs/features.md): a favorited food appears at the top of search results ahead
 * of an unfavorited equivalent. The server's catalog_search takes no favorites input, so
 * CatalogSearch moves starred rows up on the client. Reordering only: a starred food the account's
 * policy blocks keeps its off-plan tag and its Avoid tag.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { FavoriteRow } from "@/lib/favorites";
import type { FoodSearchHit } from "@/lib/server/catalog";

const state = vi.hoisted(() => ({
  favorites: [] as FavoriteRow[],
  refs: {} as Record<string, string>,
  hits: [] as FoodSearchHit[],
}));

vi.mock("@/lib/favorites-client", () => ({ listFavorites: vi.fn(async () => state.favorites) }));
vi.mock("@/lib/log-client", () => ({ cachedFoodRef: (key: string) => state.refs[key] ?? null }));
vi.mock("@/lib/catalog-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/catalog-client")>();
  return {
    ...actual,
    createSearchController: () => ({
      search: async () => ({ kind: "online", hits: state.hits, queryClass: "generic",
        autoResolve: null, catalogVersion: "test" }),
      cancel: () => {},
    }),
  };
});

import CatalogSearch from "@/components/CatalogSearch";
import { FAVORITES_CHANGED_EVENT } from "@/lib/favorites";

function hit(catalogFoodId: number, extra: Partial<FoodSearchHit> = {}): FoodSearchHit {
  return {
    catalogFoodId, revisionId: catalogFoodId * 10, description: `Yogurt plain ${catalogFoodId}`, brand: null,
    source: "fdc_sr_legacy", qualityClass: "analytical", qualityFlags: [],
    prepState: null, score: 0.9, prefStatus: null, policyCategories: [],
    policy: { verdict: "allowed" },
    kcalPer100g: 60, per100g: null, portions: [], defaultPortion: null, ...extra,
  };
}

/** The visible row order, by description. */
function order(): string[] {
  return screen.getAllByRole("button").map((b) => b.textContent ?? "")
    .map((text) => /Yogurt plain \d+/.exec(text)?.[0]).filter((name): name is string => !!name);
}

async function search() {
  render(<CatalogSearch mine={{}} onPick={() => {}} />);
  fireEvent.change(screen.getByRole("searchbox", { name: "Search foods" }), { target: { value: "yogurt" } });
  await screen.findByText("Yogurt plain 1");
}

beforeEach(() => {
  state.favorites = [];
  state.refs = {};
  state.hits = [hit(1), hit(2), hit(3)];
});
afterEach(() => cleanup());

it("keeps the server order when nothing is starred", async () => {
  await search();
  expect(order()).toEqual(["Yogurt plain 1", "Yogurt plain 2", "Yogurt plain 3"]);
});

it("moves a food starred by its food ref ahead of the unstarred equivalent", async () => {
  state.refs = { "catalog:3": "ref-3" };
  state.favorites = [{ kind: "food", id: "ref-3", name: "Yogurt", sort: 1, foodRefId: "ref-3" }];
  await search();
  await waitFor(() => expect(order()).toEqual(["Yogurt plain 3", "Yogurt plain 1", "Yogurt plain 2"]));
});

it("matches a star by the catalog food it remembered when no ref is cached", async () => {
  state.favorites = [{ kind: "food", id: "ref-x", name: "Yogurt", sort: 1, foodRefId: "ref-x", catalogFoodId: 2 }];
  await search();
  await waitFor(() => expect(order()).toEqual(["Yogurt plain 2", "Yogurt plain 1", "Yogurt plain 3"]));
});

it("keeps the server order among starred rows (stable)", async () => {
  state.refs = { "catalog:2": "ref-2", "catalog:3": "ref-3" };
  state.favorites = [
    { kind: "food", id: "ref-3", name: "Yogurt", sort: 1, foodRefId: "ref-3" },
    { kind: "food", id: "ref-2", name: "Yogurt", sort: 2, foodRefId: "ref-2" },
  ];
  await search();
  await waitFor(() => expect(order()).toEqual(["Yogurt plain 2", "Yogurt plain 3", "Yogurt plain 1"]));
});

it("a starred food the policy blocks still shows blocked after it moves up", async () => {
  state.hits = [hit(1), hit(2, { prefStatus: "avoid",
    policy: { verdict: "blocked", reason: "allergen:dairy" } })];
  state.refs = { "catalog:2": "ref-2" };
  state.favorites = [{ kind: "food", id: "ref-2", name: "Yogurt", sort: 1, foodRefId: "ref-2" }];
  await search();
  await waitFor(() => expect(order()).toEqual(["Yogurt plain 2", "Yogurt plain 1"]));
  const [starred, plain] = screen.getAllByRole("button").filter((b) => /Yogurt plain/.test(b.textContent ?? ""));
  expect(starred.textContent).toContain("off-plan: dairy");
  expect(starred.textContent).toContain("Avoid");
  expect(plain.textContent).not.toContain("off-plan");
  expect(plain.textContent).not.toContain("Avoid");
});

it("rereads the stars when a star changes elsewhere", async () => {
  await search();
  expect(order()).toEqual(["Yogurt plain 1", "Yogurt plain 2", "Yogurt plain 3"]);
  state.refs = { "catalog:3": "ref-3" };
  state.favorites = [{ kind: "food", id: "ref-3", name: "Yogurt", sort: 1, foodRefId: "ref-3" }];
  window.dispatchEvent(new Event(FAVORITES_CHANGED_EVENT));
  await waitFor(() => expect(order()).toEqual(["Yogurt plain 3", "Yogurt plain 1", "Yogurt plain 2"]));
});
