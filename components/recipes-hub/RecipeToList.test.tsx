// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { RecipeSwaps } from "@/components/recipes-hub/IngredientSwap";
import { resetTestAccount, TEST_USER } from "@/tests/helpers/account";
import { btn, qBtn, tap } from "@/tests/recipes/_dom";
import { cand, known, macroLine } from "@/tests/recipes/_support";

const client = vi.hoisted(() => ({
  listShoppingPeriods: vi.fn(), getShoppingPeriod: vi.fn(), addToCurrentShoppingList: vi.fn(),
}));
vi.mock("@/lib/shopping-client", () => client);
const mod = await import("@/components/recipes-hub/RecipeToList");
const { default: RecipeToList, LIST_FAILED, LIST_SWAPS_UNCHECKED } = mod;
const { default: RecipeDetails } = await import("@/components/RecipeDetails");
const { localToday } = await import("@/lib/shopping/labels");

const line = (seq: number, name: string, extra = {}) => macroLine(seq, name, 100, [10, 5, 3], extra);
const recipe = (ingredients = [line(1, "Carrots"), line(2, "Rice, brown"), line(3, "Chicken"), line(4, "Parsley", { required: false })], over = {}) =>
  cand({ recipeId: "r1", revisionId: "v1", name: "Skillet", ingredients, steps: [{ seq: 1, text: "Cook." }],
    nutritionPerServing: { kcal: known(500), protein: known(40), carbs: known(40), fat: known(10) }, ...over });
const noSwaps = (over: Record<string, unknown> = {}) =>
  ({ swaps: [], recheck: vi.fn(async () => null), ...over }) as unknown as RecipeSwaps;
const show = (r = recipe(), checked: number[] = [], swaps = noSwaps()) => render(<RecipeToList recipe={r} checked={checked} swaps={swaps} />);
/** The server's answer: every name lands except the ones told to fail. */
const answer = (failing: string[] = []) => async (names: string[]) => ({
  lines: names.filter((n) => !failing.includes(n)).map((name) => ({ id: name, name })),
  created: new Map(), failed: names.filter((n) => failing.includes(n)), uncertain: [],
});
const press = async (name: string | RegExp) => { await act(async () => { tap(name); }); await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const sent = (call = 0) => client.addToCurrentShoppingList.mock.calls[call];

beforeEach(async () => {
  vi.clearAllMocks(); localStorage.clear(); sessionStorage.clear(); await resetTestAccount();
  client.listShoppingPeriods.mockResolvedValue([]);
  client.addToCurrentShoppingList.mockImplementation(answer());
});
afterEach(cleanup);

it("counts required unticked ingredients and follows ticks at once", () => {
  render(<RecipeDetails recipe={recipe()} />);
  expect(btn("Add 3 to shopping list")).toBeTruthy();
  const box = screen.getAllByRole("checkbox")[0];
  fireEvent.click(box); expect(btn("Add 2 to shopping list")).toBeTruthy();
  fireEvent.click(box); expect(btn("Add 3 to shopping list")).toBeTruthy();
});

it("sends one call with today, the zone, the swapped name and whole names, skipping ticked and optional ones", async () => {
  const swaps = noSwaps({ swaps: [{ seq: 3, name: "Tofu", foodRefId: "t" }], recheck: vi.fn(async () => ({ version: 1, cleared: false })) });
  show(recipe(), [1], swaps);
  await press("Add 2 to shopping list");
  expect(client.addToCurrentShoppingList).toHaveBeenCalledTimes(1);
  expect(sent().slice(0, 3)).toEqual([["Rice, brown", "Tofu"], localToday(), Intl.DateTimeFormat().resolvedOptions().timeZone]);
  expect(screen.getByText("Added 2 to your shopping list.")).toBeTruthy();
});

it("sends nothing when the swaps no longer pass the food rules", async () => {
  show(recipe(), [], noSwaps({ swaps: [{ seq: 3, name: "Tofu" }], recheck: vi.fn(async () => ({ version: -1, cleared: true })) }));
  await press("Add 3 to shopping list");
  expect(client.addToCurrentShoppingList).not.toHaveBeenCalled();
  expect(screen.getByRole("alert").textContent).toBe(LIST_SWAPS_UNCHECKED);
});

it("sends once on a double tap and is disabled while pending", async () => {
  let land!: () => void;
  client.addToCurrentShoppingList.mockImplementation((names: string[]) => new Promise((res) => { land = () => void answer()(names).then(res); }));
  show();
  const button = btn("Add 3 to shopping list");
  await act(async () => { fireEvent.click(button); fireEvent.click(button); });
  await vi.waitFor(() => expect(client.addToCurrentShoppingList).toHaveBeenCalled());
  expect(button.disabled).toBe(true);
  await act(async () => { land(); });
  expect(client.addToCurrentShoppingList).toHaveBeenCalledTimes(1);
  expect(button.disabled).toBe(false);
});

it("skips names open on the current list, not ticked-off ones, and counts both outcomes", async () => {
  client.listShoppingPeriods.mockResolvedValue([{ id: "p", startDate: "2000-01-01", endDate: "2999-01-01" }]);
  client.getShoppingPeriod.mockResolvedValue({ readComplete: true, lines: [{ name: "rice,  Brown", checked: false }, { name: "Carrots", checked: true }] });
  show(recipe([line(1, "Carrots"), line(2, "Rice, brown"), line(3, "carrots")]));
  await press("Add 3 to shopping list");
  expect(sent()[0]).toEqual(["Carrots"]);
  expect(screen.getByText("Added 1 to your shopping list. 1 already on it.")).toBeTruthy();
});

it("says so and calls nothing when everything is already there", async () => {
  client.listShoppingPeriods.mockResolvedValue([{ id: "p", startDate: "2000-01-01", endDate: "2999-01-01" }]);
  client.getShoppingPeriod.mockResolvedValue({ lines: [{ name: "Carrots", checked: false }] });
  show(recipe([line(1, "Carrots")]));
  await press("Add 1 to shopping list");
  expect(client.addToCurrentShoppingList).not.toHaveBeenCalled();
  expect(screen.getByText("It is already on your shopping list.")).toBeTruthy();
});

it("sends at most 20 and says how many were left", async () => {
  show(recipe(Array.from({ length: 23 }, (_, i) => line(i + 1, `Food ${i}`))));
  await press("Add 23 to shopping list");
  expect(sent()[0]).toHaveLength(20);
  expect(screen.getByText("Added 20 to your shopping list. 3 more not added. Up to 20 go at a time.")).toBeTruthy();
});

it("names what failed and retries only that, with the same request IDs", async () => {
  client.addToCurrentShoppingList.mockImplementationOnce(answer(["Chicken"]));
  show();
  await press("Add 3 to shopping list");
  expect(screen.getByRole("alert").textContent).toBe("Added 2 to your shopping list. Couldn't add: Chicken.");
  await press("Retry 1 not added");
  expect(sent(1)[0]).toEqual(["Chicken"]);
  expect(sent(1)[3]).toEqual([sent(0)[3][2]]);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByText("Added 3 to your shopping list.")).toBeTruthy();
});

it("shows a failure and no success offline, then works on the next tap", async () => {
  client.listShoppingPeriods.mockRejectedValueOnce(new TypeError("offline"));
  show();
  await press("Add 3 to shopping list");
  expect(screen.getByRole("alert").textContent).toBe(LIST_FAILED);
  expect(screen.queryByText(/^Added/)).toBeNull();
  expect(btn("Add 3 to shopping list").disabled).toBe(false);
});

it("does not add against half a list", async () => {
  client.listShoppingPeriods.mockResolvedValue([{ id: "p", startDate: "2000-01-01", endDate: "2999-01-01" }]);
  client.getShoppingPeriod.mockResolvedValue({ readComplete: false, lines: [] });
  show();
  await press("Add 3 to shopping list");
  expect(client.addToCurrentShoppingList).not.toHaveBeenCalled();
  expect(screen.getByRole("alert").textContent).toBe(LIST_FAILED);
});

it("renders nothing for link_only, nothing to add, or a recipe the server blocked", () => {
  const linkOnly = recipe();
  for (const r of [
    { ...linkOnly, source: { ...linkOnly.source, rightsKind: "link_only" as const } },
    recipe([line(1, "Parsley", { required: false })]),
    { ...recipe(), ruleMark: { verdict: "blocked" as const, reason: "Off your rules" } },
  ]) expect(show(r).container.innerHTML).toBe("");
  expect(show(recipe([line(1, "Carrots")]), [1]).container.innerHTML).toBe("");
  expect(qBtn(/shopping list/)).toBeNull();
});

it("never sends a food on Avoid", async () => {
  localStorage.setItem("meal-companion:food-pref-refs", JSON.stringify({ [TEST_USER]: { "membership:Chicken": { status: "avoid", note: null, rev: 1 } } }));
  show();
  await press("Add 2 to shopping list");
  expect(sent()[0]).toEqual(["Carrots", "Rice, brown"]);
  expect(screen.getByText("1 left out: on your Avoid list.")).toBeTruthy();
});

it("holds the button back when the recipe was judged under other food rules", () => {
  show({ ...recipe(), ruleMark: null, ruleMarkRulesKey: "other-rules" });
  expect(qBtn(/shopping list/)).toBeNull();
  expect(screen.getByText(mod.LIST_RECHECK)).toBeTruthy();
});

it("says Shopping is coming soon when the server closes it to this account", async () => {
  client.listShoppingPeriods.mockRejectedValue(new Error("Shopping is coming soon for your account."));
  show();
  await press("Add 3 to shopping list");
  expect(screen.getByRole("alert").textContent).toBe("Shopping is coming soon for your account.");
});

const avoid = (name: string) => localStorage.setItem("meal-companion:food-pref-refs",
  JSON.stringify({ [TEST_USER]: { [`membership:${name}`]: { status: "avoid", note: null, rev: 1 } } }));
/** Taps Add, runs `change` while the list is still being read, then lets the read answer. */
const changeWhilePending = async (change: () => void, r = recipe()) => {
  let land!: () => void;
  client.listShoppingPeriods.mockImplementationOnce(() => new Promise((res) => { land = () => res([]); }));
  const view = show(r);
  await act(async () => { tap("Add 3 to shopping list"); });
  await vi.waitFor(() => expect(client.listShoppingPeriods).toHaveBeenCalled());
  await act(async () => { change(); });
  await act(async () => { land(); await new Promise((res) => setTimeout(res, 0)); });
  return view;
};

it.each(["Parsley", "Chicken"])("holds a recipe judged under other rules even with %s on Avoid", (name) => {
  avoid(name);
  show({ ...recipe(), ruleMark: null, ruleMarkRulesKey: "other-rules" });
  expect(qBtn(/shopping list/)).toBeNull();
  expect(screen.getByText(mod.LIST_RECHECK)).toBeTruthy();
});

it("sends nothing when a food goes on Avoid while the add is pending, then sends the rest", async () => {
  await changeWhilePending(() => { avoid("Chicken"); window.dispatchEvent(new Event("recipe-avoid-changed")); });
  expect(client.addToCurrentShoppingList).not.toHaveBeenCalled();
  expect(screen.getByRole("alert").textContent).toBe(mod.LIST_AVOID_CHANGED);
  await press("Add 2 to shopping list");
  expect(sent()[0]).toEqual(["Carrots", "Rice, brown"]);
});

it("sends nothing when the recipe goes stale while the add is pending", async () => {
  const { RecipeFreshness } = await import("@/lib/recipes/recipe-freshness");
  let land!: () => void;
  client.listShoppingPeriods.mockImplementationOnce(() => new Promise((res) => { land = () => res([]); }));
  const tree = (stale: boolean) => <RecipeFreshness.Provider value={{ stale }}>
    <RecipeToList recipe={{ ...recipe(), ruleMark: null, ruleMarkRulesKey: phoneRulesKey() }} checked={[]} swaps={noSwaps()} />
  </RecipeFreshness.Provider>;
  const { phoneRulesKey } = await import("@/lib/recipes/recipe-freshness");
  const view = render(tree(false));
  await act(async () => { tap("Add 3 to shopping list"); });
  await vi.waitFor(() => expect(client.listShoppingPeriods).toHaveBeenCalled());
  view.rerender(tree(true));
  await act(async () => { land(); await new Promise((res) => setTimeout(res, 0)); });
  expect(client.addToCurrentShoppingList).not.toHaveBeenCalled();
  expect(screen.getAllByText(mod.LIST_RECHECK)).toHaveLength(1);
});

it("keeps the success message's live region rendered while empty", () => {
  const { container } = show();
  const region = container.querySelector('[aria-live="polite"]')!;
  expect(region.className).not.toContain("empty:hidden");
});
