// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { FAVORITES_CHANGED_EVENT, type FavoriteRow } from "@/lib/favorites";
import type { FoodSearchHit } from "@/lib/server/catalog";

const state = vi.hoisted(() => ({
  favorites: [] as FavoriteRow[],
  refs: {} as Record<string, string>,
  hits: [] as FoodSearchHit[],
  prefRefs: {} as Record<string, { userRefId: string; catalogRefId?: string }>,
}));
vi.mock("@/lib/favorites-client", () => ({ listFavorites: vi.fn(async () => state.favorites) }));
vi.mock("@/lib/log-client", () => ({ cachedFoodRef: (k: string) => state.refs[k] ?? null }));
vi.mock("@/lib/foods/prefs-client", async (orig) => ({
  ...await orig<typeof import("@/lib/foods/prefs-client")>(), readPrefRefCache: () => state.prefRefs,
}));
vi.mock("@/lib/catalog-client", async (orig) => ({
  ...await orig<typeof import("@/lib/catalog-client")>(),
  createSearchController: () => ({
    search: async () => ({ kind: "online", hits: state.hits, queryClass: "generic", autoResolve: null, catalogVersion: "test" }),
    cancel: () => {},
  }),
}));

import CatalogSearch from "@/components/CatalogSearch";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import type { Food } from "@/lib/foods";
import { SYNCED_EVENT } from "@/lib/sync/client";
import { TEST_USER } from "@/tests/helpers/account";

const BLOCKED = { verdict: "blocked", reason: "allergen:dairy" } as const;
const fav = (id: string, sort: number, extra: Partial<FavoriteRow> = {}): FavoriteRow =>
  ({ kind: "food", id, name: "Yogurt", sort, foodRefId: id, ...extra });
const hit = (id: number, extra: Partial<FoodSearchHit> = {}): FoodSearchHit => ({
  catalogFoodId: id, revisionId: id * 10, description: `Yogurt plain ${id}`, brand: null, source: "fdc_sr_legacy",
  qualityClass: "analytical", qualityFlags: [], prepState: null, score: 0.9, prefStatus: null, policyCategories: [],
  policy: { verdict: "allowed" }, kcalPer100g: 60, per100g: null, portions: [], defaultPortion: null, ...extra,
});
const order = () => screen.getAllByRole("button")
  .map((b) => /Yogurt plain \d+/.exec(b.textContent ?? "")?.[0]).filter((n): n is string => !!n);
const names = (ids: number[]) => ids.map((n) => `Yogurt plain ${n}`);
async function search(maxResults?: number, mine: Record<string, Food> = {}) {
  render(<CatalogSearch mine={mine} onPick={() => {}} maxResults={maxResults} />);
  fireEvent.change(screen.getByRole("searchbox", { name: "Search foods" }), { target: { value: "yogurt" } });
  await screen.findByText("Yogurt plain 1");
}

beforeEach(() => {
  unbindAccount(); bindAccount(TEST_USER);
  state.prefRefs = {}; state.favorites = []; state.refs = {};
  state.hits = [hit(1), hit(2), hit(3)];
});
afterEach(() => { cleanup(); unbindAccount(); });

it.each([
  ["unstarred keeps server order", {}, [], [1, 2, 3]],
  ["food ref lifts starred row", { "catalog:3": "ref-3" }, [fav("ref-3", 1)], [3, 1, 2]],
  ["catalogFoodId lifts without cached ref", {}, [fav("ref-x", 1, { catalogFoodId: 2 })], [2, 1, 3]],
  ["stable server order among starred rows", { "catalog:2": "ref-2", "catalog:3": "ref-3" },
    [fav("ref-3", 1), fav("ref-2", 2)], [2, 3, 1]],
])("%s", async (_label, refs, favorites, expected) => {
  state.refs = refs; state.favorites = favorites;
  await search();
  await waitFor(() => expect(order()).toEqual(names(expected)));
});

it("keeps blocked and Avoid stars in place with tags, and never evicts allowed rows from a capped list", async () => {
  state.hits = [hit(1), hit(2, { prefStatus: "avoid", policy: BLOCKED }), hit(3)];
  state.refs = { "catalog:2": "ref-2", "catalog:3": "ref-3" };
  state.favorites = [fav("ref-2", 1), fav("ref-3", 2)];
  await search();
  await waitFor(() => expect(order()).toEqual(names([3, 1, 2])));
  const blocked = screen.getAllByRole("button").find((b) => b.textContent?.includes("Yogurt plain 2"))!;
  expect(blocked.textContent).toContain("off-plan: dairy");
  expect(blocked.textContent).toContain("Avoid");

  cleanup();
  state.hits = [hit(1), hit(2, { prefStatus: "avoid" })];
  state.refs = { "catalog:2": "ref-2" }; state.favorites = [fav("ref-2", 1)];
  await search();
  await new Promise((r) => setTimeout(r, 50));
  expect(order()).toEqual(names([1, 2]));

  cleanup();
  state.hits = [...[1, 2, 3, 4, 5].map((id) => hit(id)), ...[6, 7, 8, 9, 10].map((id) => hit(id, { policy: BLOCKED }))];
  state.refs = Object.fromEntries([6, 7, 8, 9, 10].map((id) => [`catalog:${id}`, `ref-${id}`]));
  state.favorites = [6, 7, 8, 9, 10].map((id) => fav(`ref-${id}`, id));
  await search(5);
  await new Promise((r) => setTimeout(r, 50));
  expect(order()).toEqual(names([1, 2, 3, 4, 5]));
});

it("says that a food is not verified, also when its star moves it to the top", async () => {
  state.hits = [hit(1), hit(2, { policy: BLOCKED }), hit(3, { policy: { verdict: "unverified" } })];
  state.refs = { "catalog:3": "ref-3" }; state.favorites = [fav("ref-3", 1)];
  await search();
  await waitFor(() => expect(order()).toEqual(names([3, 1, 2])));
  const said = (id: number) => screen.getAllByRole("button").find((b) => b.textContent?.includes(`Yogurt plain ${id}`))!.textContent!.includes("Not verified");
  expect([1, 2, 3].map(said)).toEqual([false, false, true]);
});

it.each([SYNCED_EVENT, FAVORITES_CHANGED_EVENT])("rereads stars on %s", async (ev) => {
  await search();
  expect(order()).toEqual(names([1, 2, 3]));
  state.refs = { "catalog:3": "ref-3" }; state.favorites = [fav("ref-3", 1)];
  window.dispatchEvent(new Event(ev));
  await waitFor(() => expect(order()).toEqual(names([3, 1, 2])));
});

it("matches a synced star through the foods ref cache", async () => {
  state.prefRefs = { "food-a": { userRefId: "uref-a" } };
  state.favorites = [fav("uref-a", 1)];
  await search(undefined, { "food-a": { id: "food-a", name: "Yogurt", catalogFoodId: 3 } as Food });
  await waitFor(() => expect(order()).toEqual(names([3, 1, 2])));
});
