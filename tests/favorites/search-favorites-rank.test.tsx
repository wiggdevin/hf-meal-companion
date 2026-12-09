// @vitest-environment jsdom
/**
 * F-064 acceptance (docs/features.md): a favorited food appears at the top of search results ahead
 * of an unfavorited equivalent. The server's catalog_search takes no favorites input, so
 * CatalogSearch moves starred rows up on the client. Reordering only, and only for a food the user
 * can eat: a starred food the account's policy blocks, or one on Avoid, keeps its server place and
 * its tags, so it can never push an allowed food out of a capped list.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { FavoriteRow } from "@/lib/favorites";
import type { FoodSearchHit } from "@/lib/server/catalog";

const state = vi.hoisted(() => ({
  favorites: [] as FavoriteRow[],
  refs: {} as Record<string, string>,
  hits: [] as FoodSearchHit[],
  prefRefs: {} as Record<string, { userRefId: string; catalogRefId?: string }>,
}));

vi.mock("@/lib/favorites-client", () => ({ listFavorites: vi.fn(async () => state.favorites) }));
vi.mock("@/lib/log-client", () => ({ cachedFoodRef: (key: string) => state.refs[key] ?? null }));
vi.mock("@/lib/foods/prefs-client", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/foods/prefs-client")>(),
  readPrefRefCache: () => state.prefRefs,
}));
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
import { bindAccount, unbindAccount } from "@/lib/device/account";
import type { Food } from "@/lib/foods";
import { TEST_USER } from "@/tests/helpers/account";
import { FAVORITES_CHANGED_EVENT } from "@/lib/favorites";
import { SYNCED_EVENT } from "@/lib/sync/client";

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

async function search(maxResults?: number, mine: Record<string, Food> = {}) {
  render(<CatalogSearch mine={mine} onPick={() => {}} maxResults={maxResults} />);
  fireEvent.change(screen.getByRole("searchbox", { name: "Search foods" }), { target: { value: "yogurt" } });
  await screen.findByText("Yogurt plain 1");
}

beforeEach(() => {
  unbindAccount(); bindAccount(TEST_USER);
  state.prefRefs = {};
  state.favorites = [];
  state.refs = {};
  state.hits = [hit(1), hit(2), hit(3)];
});
afterEach(() => { cleanup(); unbindAccount(); });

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

const BLOCKED = { verdict: "blocked", reason: "allergen:dairy" } as const;

it("a starred food the policy blocks keeps its place and its tags", async () => {
  state.hits = [hit(1), hit(2, { prefStatus: "avoid", policy: BLOCKED }), hit(3)];
  state.refs = { "catalog:2": "ref-2", "catalog:3": "ref-3" };
  state.favorites = [
    { kind: "food", id: "ref-2", name: "Yogurt", sort: 1, foodRefId: "ref-2" },
    { kind: "food", id: "ref-3", name: "Yogurt", sort: 2, foodRefId: "ref-3" },
  ];
  await search();
  // The allowed star moves up; the blocked star stays where the server put it.
  await waitFor(() => expect(order()).toEqual(["Yogurt plain 3", "Yogurt plain 1", "Yogurt plain 2"]));
  const blocked = screen.getAllByRole("button").find((b) => b.textContent?.includes("Yogurt plain 2"))!;
  expect(blocked.textContent).toContain("off-plan: dairy");
  expect(blocked.textContent).toContain("Avoid");
});

it("a starred food on Avoid is not moved up", async () => {
  state.hits = [hit(1), hit(2, { prefStatus: "avoid" })];
  state.refs = { "catalog:2": "ref-2" };
  state.favorites = [{ kind: "food", id: "ref-2", name: "Yogurt", sort: 1, foodRefId: "ref-2" }];
  await search();
  // Give the favorites read time to land, then check nothing moved.
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(order()).toEqual(["Yogurt plain 1", "Yogurt plain 2"]);
});

it("five starred blocked foods never push the allowed ones out of a five-row list", async () => {
  state.hits = [...[1, 2, 3, 4, 5].map((id) => hit(id)),
    ...[6, 7, 8, 9, 10].map((id) => hit(id, { policy: BLOCKED }))];
  state.refs = Object.fromEntries([6, 7, 8, 9, 10].map((id) => [`catalog:${id}`, `ref-${id}`]));
  state.favorites = [6, 7, 8, 9, 10].map((id) =>
    ({ kind: "food" as const, id: `ref-${id}`, name: "Yogurt", sort: id, foodRefId: `ref-${id}` }));
  await search(5);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(order()).toEqual(["Yogurt plain 1", "Yogurt plain 2", "Yogurt plain 3", "Yogurt plain 4", "Yogurt plain 5"]);
});

it("rereads the stars when a sync lands favorites from another device", async () => {
  await search();
  expect(order()).toEqual(["Yogurt plain 1", "Yogurt plain 2", "Yogurt plain 3"]);
  state.refs = { "catalog:3": "ref-3" };
  state.favorites = [{ kind: "food", id: "ref-3", name: "Yogurt", sort: 1, foodRefId: "ref-3" }];
  window.dispatchEvent(new Event(SYNCED_EVENT));
  await waitFor(() => expect(order()).toEqual(["Yogurt plain 3", "Yogurt plain 1", "Yogurt plain 2"]));
});

it("rereads the stars when a star changes elsewhere", async () => {
  await search();
  expect(order()).toEqual(["Yogurt plain 1", "Yogurt plain 2", "Yogurt plain 3"]);
  state.refs = { "catalog:3": "ref-3" };
  state.favorites = [{ kind: "food", id: "ref-3", name: "Yogurt", sort: 1, foodRefId: "ref-3" }];
  window.dispatchEvent(new Event(FAVORITES_CHANGED_EVENT));
  await waitFor(() => expect(order()).toEqual(["Yogurt plain 3", "Yogurt plain 1", "Yogurt plain 2"]));
});

it("matches a synced star on a food in the user's list through the foods ref cache", async () => {
  // Starred on another device from the Foods list: the star is the food's own ref, this device has
  // no memory of its catalog food and no log ref for it, but its foods ref cache knows the ref.
  state.prefRefs = { "food-a": { userRefId: "uref-a" } };
  state.favorites = [{ kind: "food", id: "uref-a", name: "Yogurt", sort: 1, foodRefId: "uref-a" }];
  const mine = { "food-a": { id: "food-a", name: "Yogurt", catalogFoodId: 3 } as Food };
  await search(undefined, mine);
  await waitFor(() => expect(order()).toEqual(["Yogurt plain 3", "Yogurt plain 1", "Yogurt plain 2"]));
});
