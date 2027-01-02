// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { RecipeSwaps } from "@/components/recipes-hub/IngredientSwap";
import { resetTestAccount, TEST_USER } from "@/tests/helpers/account";
import { btn, qBtn, tap } from "@/tests/recipes/_dom";
import { cand, known, macroLine } from "@/tests/recipes/_support";
import { pantryRow, shopLine } from "@/tests/shopping/_s2_plan";
import type { ShoppingLine } from "@/lib/shopping/types";

const client = vi.hoisted(() => ({
  listShoppingPeriods: vi.fn(), getShoppingPeriod: vi.fn(), listPantry: vi.fn(), createShoppingPeriod: vi.fn(), addManualShoppingLine: vi.fn(), patchShoppingLine: vi.fn(),
}));
vi.mock("@/lib/shopping-client", () => client);
const mod = await import("@/components/recipes-hub/RecipeToList");
const { default: RecipeToList, LIST_ALREADY, LIST_FAILED, LIST_SWAPS_UNCHECKED } = mod;
const { default: RecipeDetails } = await import("@/components/RecipeDetails");
const { localToday } = await import("@/lib/shopping/labels");

const line = (seq: number, name: string, extra = {}) => macroLine(seq, name, 100, [10, 5, 3], extra);
const recipe = (ingredients = [line(1, "Carrots"), line(2, "Rice, brown"), line(3, "Chicken"), line(4, "Parsley", { required: false })], over = {}) =>
  cand({ recipeId: "r1", revisionId: "v1", name: "Skillet", ingredients, steps: [{ seq: 1, text: "Cook." }],
    nutritionPerServing: { kcal: known(500), protein: known(40), carbs: known(40), fat: known(10) }, ...over });
const noSwaps = (over: Record<string, unknown> = {}) =>
  ({ swaps: [], recheck: vi.fn(async () => null), ...over }) as unknown as RecipeSwaps;
const show = (r = recipe(), checked: number[] = [], swaps = noSwaps(), servings = r.servings) => render(<RecipeToList recipe={r} checked={checked} swaps={swaps} servings={servings} />);
type Row = Partial<ShoppingLine> & { name: string };
let made = 0;
const rowOf = (row: Row) => shopLine({ id: `line-${++made}`, origin: "manual", category: "manual", needGrams: null, confirmedStockGrams: null, buyGrams: null, sources: [], ...row });
/** What the week's own meals need of a food. */
const planned = (qty: number, slotId = "meal-2", recipeId: string | null = null) => ({ localDate: "2026-12-07", slotId, recipeId, recipeRevisionId: recipeId, ingredientSeq: 1, batchId: null, requiredGrams: null, amount: { qty, unit: "oz" } });
/** The open list, which holds these rows from the start and keeps what is written. Like the server, it refuses a change to a row that another change was faster with, and makes one row for one request id. */
function openList(...rows: Row[]) {
  let lines = rows.map(rowOf);
  const ids = new Set<string>();
  client.listShoppingPeriods.mockResolvedValue([{ id: "p", startDate: "2000-01-01", endDate: "2999-01-01" }]);
  client.getShoppingPeriod.mockImplementation(async () => ({ readComplete: true, period: { id: "p", startDate: "2000-01-01", endDate: "2999-01-01" }, lines }));
  client.addManualShoppingLine.mockImplementation(async (_period: string, name: string, id: string, _account: unknown, extra: Partial<ShoppingLine>) => { if (!ids.has(id)) lines = [...lines, rowOf({ ...extra, name })]; ids.add(id); });
  client.patchShoppingLine.mockImplementation(async (line: ShoppingLine, patch: Partial<ShoppingLine>) => {
    if (lines.find((l) => l.id === line.id)?.revision !== line.revision) throw new Error("409");
    lines = lines.map((l) => (l.id === line.id ? { ...l, ...patch, revision: l.revision + 1 } : l));
  });
  return Object.assign(() => lines.map((l) => [l.name, l.note]), { tick: (name: string) => { lines = lines.map((l) => (l.name === name ? { ...l, checked: true } : l)); } });
}
/** What was written: every name with its note. */
const written = () => client.addManualShoppingLine.mock.calls.map(([, name, , , extra]) => [name, extra.note]);
const names = () => written().map(([name]) => name);
const press = async (name: string | RegExp) => { await act(async () => { tap(name); }); await vi.waitFor(() => expect(document.querySelector("[aria-busy=true], [disabled]")).toBeNull()); };
const LEAN = { quantity: 100, unit: "g" };

beforeEach(async () => {
  vi.clearAllMocks(); localStorage.clear(); sessionStorage.clear(); await resetTestAccount();
  client.listShoppingPeriods.mockResolvedValue([]);
  client.listPantry.mockResolvedValue([]); client.createShoppingPeriod.mockResolvedValue({ id: "new" });
  client.addManualShoppingLine.mockReset().mockResolvedValue({}); client.patchShoppingLine.mockReset().mockResolvedValue({});
});
afterEach(cleanup);

it("counts required unticked ingredients and follows ticks at once", () => {
  render(<RecipeDetails recipe={recipe()} />);
  expect(btn("Add 3 to shopping list")).toBeTruthy();
  const box = screen.getAllByRole("checkbox")[0];
  fireEvent.click(box); expect(btn("Add 2 to shopping list")).toBeTruthy();
  fireEvent.click(box); expect(btn("Add 3 to shopping list")).toBeTruthy();
});

it("opens a list for this week, and writes each food once with its amount, its record and the recipe", async () => {
  const swaps = noSwaps({ swaps: [{ seq: 3, name: "Tofu", foodRefId: "t" }], recheck: vi.fn(async () => ({ version: 1, cleared: false })) });
  show(recipe([line(1, "Carrots"), line(2, "Rice, brown"), line(3, "Chicken"), line(5, "Carrots, grated", { foodDbId: "carrot-raw" }), line(4, "Parsley", { required: false })]), [], swaps);
  await press("Add 3 to shopping list");
  expect(client.createShoppingPeriod.mock.calls[0][0]).toMatchObject({ startDate: localToday(), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone });
  expect(written()).toEqual([["Carrots", "About 8 oz · 1 meal"], ["Tofu", "About 4 oz · 1 meal"], ["Rice, brown", "About 4 oz · 1 meal"]]);
  const [period, , , , extra] = client.addManualShoppingLine.mock.calls[1];
  expect([period, extra]).toEqual(["new", { note: "About 4 oz · 1 meal", suggested: true, identity: expect.objectContaining({ foodRefId: "t" }),
    sources: [expect.objectContaining({ localDate: localToday(), recipeId: "r1", recipeRevisionId: "v1", ingredientSeq: 3, ingredientName: "Tofu" })] }]);
  expect(client.addManualShoppingLine.mock.calls[0][4].sources.map((s: { ingredientSeq: number }) => s.ingredientSeq)).toEqual([1, 5]);
  expect(screen.getByText("Added 3 to your shopping list.")).toBeTruthy();
});

it("buys for the servings on the page, and shows them there", async () => {
  render(<RecipeDetails recipe={recipe([line(1, "Carrots", LEAN)], { servings: 2 })} />);
  expect(screen.getByText("100 g")).toBeTruthy();
  for (const _ of [3, 4]) await act(async () => { tap("More servings"); });
  expect(screen.getByText("200 g")).toBeTruthy();
  await act(async () => { tap("Fewer servings"); });
  expect(screen.getByText("150 g")).toBeTruthy();
  await act(async () => { tap("More servings"); });
  await press("Add 1 to shopping list");
  expect(written()).toEqual([["Carrots", "About 8 oz · 1 meal"]]);
});

it("sends nothing when the swaps no longer pass the food rules", async () => {
  show(recipe(), [], noSwaps({ swaps: [{ seq: 3, name: "Tofu" }], recheck: vi.fn(async () => ({ version: -1, cleared: true })) }));
  await press("Add 3 to shopping list");
  expect(names()).toEqual([]);
  expect(screen.getByRole("alert").textContent).toBe(LIST_SWAPS_UNCHECKED);
});

it("sends once on a double tap and is disabled while pending", async () => {
  let land!: () => void;
  client.addManualShoppingLine.mockImplementation(() => new Promise<void>((res) => { land = res; }));
  show(recipe([line(1, "Carrots")]));
  const button = btn("Add 1 to shopping list");
  await act(async () => { fireEvent.click(button); fireEvent.click(button); });
  await vi.waitFor(() => expect(client.addManualShoppingLine).toHaveBeenCalled());
  expect(button.disabled).toBe(true);
  await act(async () => { land(); });
  await vi.waitFor(() => expect(button.disabled).toBe(false));
  expect(client.addManualShoppingLine).toHaveBeenCalledTimes(1);
});

it("adds to the amount of a food that is there, and starts a new row for one that is ticked off", async () => {
  const now = openList({ name: "Brown rice" }, { name: "rice, brown", note: "About 12 oz · 2 meals", sources: [planned(6), planned(6, "meal-3")] }, { name: "Carrots", checked: true, note: "About 1 lb" });
  show();
  await press("Add 3 to shopping list");
  expect(now()).toEqual([["Brown rice", null], ["rice, brown", "About 1 lb · 3 meals"], ["Carrots", "About 1 lb"], ["Carrots", "About 4 oz · 1 meal"], ["Chicken", "About 4 oz · 1 meal"]]);
  expect(screen.getByText("Added 2 to your shopping list. More of: Rice, brown.")).toBeTruthy();
});

it("never changes an amount of the person's own, and says to look at it", async () => {
  const now = openList({ name: "Carrots", note: "the small ones" }, { name: "2 lb chicken" }, { name: "a bag of brown rice" });
  show();
  await press("Add 3 to shopping list");
  expect(now()).toEqual([["Carrots", "the small ones"], ["2 lb chicken", null], ["a bag of brown rice", null], ["Rice, brown", "About 4 oz · 1 meal"]]);
  expect(screen.getByText("Added 1 to your shopping list. On it already, check the amount: Carrots; Chicken.")).toBeTruthy();
});

it("knows the recipe when it is added again, and adds more only when asked", async () => {
  const now = openList(), once = [["Carrots", "About 4 oz · 1 meal"]];
  show(recipe([line(1, "Carrots")]));
  await press("Add 1 to shopping list");
  await press("Add 1 to shopping list");
  expect([now(), screen.getByText(LIST_ALREADY)]).toEqual([once, expect.anything()]);
  await press("Add 2 more servings");
  expect(now()).toEqual([["Carrots", "About 8 oz · 1 meal"]]);
});

it("does not add a recipe twice to the list of somebody else, where no row says what it is for", async () => {
  const now = openList({ name: "Carrots", checked: true }, { name: "Chicken", checked: true });
  const [shared] = await client.listShoppingPeriods(); client.listShoppingPeriods.mockResolvedValue([{ ...shared, shared: "theirs" }]);
  show(recipe([line(1, "Carrots"), line(3, "Chicken")])); await press("Add 2 to shopping list");
  expect([now().length, screen.getByText(LIST_ALREADY)]).toEqual([2, expect.anything()]);
  // One food that is ticked there was bought for something else.
  cleanup(); show(recipe([line(1, "Carrots"), line(5, "Tofu")])); await press("Add 2 to shopping list");
  expect(now().slice(2).map(([name]) => name)).toEqual(["Carrots", "Tofu"]); expect(screen.getByText("Added 2 to your shopping list.")).toBeTruthy();
});

it("knows it again when a planned meal is this recipe, or when its food is in the cart", async () => {
  const now = openList({ name: "Carrots", note: "About 8 oz · 1 meal", sources: [planned(8, "meal-2", "r1")] }, { name: "Chicken" });
  show(recipe([line(1, "Carrots"), line(3, "Chicken")]));
  await press("Add 2 to shopping list");
  expect(now()).toEqual([["Carrots", "About 8 oz · 1 meal"], ["Chicken", "About 4 oz · 1 meal"]]);
  expect(screen.getByText("More of: Chicken. On it already from this recipe: Carrots.")).toBeTruthy();
  now.tick("Carrots"); now.tick("Chicken");
  await press("Add 2 to shopping list");
  expect([now().length, screen.getByText(LIST_ALREADY)]).toEqual([2, expect.anything()]);
  // More of what is in the cart is a row of its own.
  await press("Add 2 more servings");
  expect(now().slice(2)).toEqual([["Carrots", "About 4 oz · 1 meal"], ["Chicken", "About 4 oz · 1 meal"]]);
});

it("adds the food that failed when more is asked for, and only that one", async () => {
  const now = openList();
  show(recipe([line(1, "Carrots"), line(2, "Leeks")]));
  await press("Add 2 to shopping list"); await press("Add 2 to shopping list");
  client.patchShoppingLine.mockImplementationOnce(client.patchShoppingLine.getMockImplementation()!).mockRejectedValueOnce(new Error("no"));
  await press("Add 2 more servings");
  expect(screen.getByRole("alert").textContent).toBe("More of: Carrots.\nCouldn't add: Leeks.");
  await press("Retry 1 not added");
  expect([now(), screen.getByText("More of: Leeks.")]).toEqual([[["Carrots", "About 8 oz · 1 meal"], ["Leeks", "About 8 oz · 1 meal"]], expect.anything()]);
});

it("does not add twice when only the answer got lost", async () => {
  const now = openList({ name: "Carrots" }), patch = client.patchShoppingLine.getMockImplementation()!, save = client.addManualShoppingLine.getMockImplementation()!;
  show(recipe([line(1, "Carrots"), line(2, "Leeks")]));
  client.patchShoppingLine.mockImplementationOnce(async (...args: unknown[]) => { await patch(...args); throw new TypeError("lost"); });
  let late: (() => Promise<unknown>) | null = null;
  client.addManualShoppingLine.mockImplementationOnce(async (...args: unknown[]) => { late = () => save(...args); throw new TypeError("lost"); });
  await press("Add 2 to shopping list");
  expect(screen.getByRole("alert").textContent).toBe("Couldn't add: Carrots; Leeks.");
  // The first write of the leeks arrives after the second one read the list.
  client.addManualShoppingLine.mockImplementationOnce(async (...args: unknown[]) => { await late!(); return save(...args); });
  await press("Retry 2 not added");
  expect(now()).toEqual([["Carrots", "About 4 oz · 1 meal"], ["Leeks", "About 4 oz · 1 meal"]]);
  expect(screen.getByText("Added 1 to your shopping list. More of: Carrots.")).toBeTruthy();
});

it("keeps two kinds of one food apart, and asks about a row that can be either", async () => {
  const milks = recipe([line(1, "Milk, whole"), line(2, "Milk, oat")]);
  const typed = openList({ name: "Milk" });
  show(milks);
  await press("Add 2 to shopping list");
  expect([typed(), screen.getByText("On it already, check the amount: Milk, whole; Milk, oat.")]).toEqual([[["Milk", null]], expect.anything()]);
  cleanup();
  const now = openList({ name: "Milk" }, { name: "Milk, oat" }, { name: "Milk, whole" });
  show(milks);
  await press("Add 2 to shopping list");
  expect(now()).toEqual([["Milk", null], ["Milk, oat", "About 4 oz · 1 meal"], ["Milk, whole", "About 4 oz · 1 meal"]]);
});

it("adds the second kind of a food also when only the first one went on the list", async () => {
  const now = openList(), save = client.addManualShoppingLine.getMockImplementation()!;
  client.addManualShoppingLine.mockImplementationOnce(async (...args: unknown[]) => save(...args)).mockRejectedValueOnce(new Error("no"));
  show(recipe([line(1, "Onion"), line(2, "Onion, red")]));
  await press("Add 2 to shopping list");
  await press("Retry 1 not added");
  expect(now()).toEqual([["Onion", "About 4 oz · 1 meal"], ["Onion, red", "About 4 oz · 1 meal"]]);
  // The first kind stood on the page alone before: its row is still not the second kind.
  cleanup();
  const later = openList();
  show(recipe([line(1, "Onion"), line(2, "Onion, red")]), [2]); await press("Add 1 to shopping list"); cleanup();
  show(recipe([line(1, "Onion"), line(2, "Onion, red")]), [1]); await press("Add 1 to shopping list");
  expect(later().map(([name]) => name)).toEqual(["Onion", "Onion, red"]);
});

it("grows its own row when one that it may not change stands before it", async () => {
  const now = openList({ name: "2 lb rice" }, { name: "Rice", origin: "plan", needGrams: 300 }, { name: "Rice", note: "About 4 oz · 1 meal", sources: [planned(4)] });
  show(recipe([line(1, "Rice")]));
  await press("Add 1 to shopping list");
  expect(now().slice(1)).toEqual([["Rice", null], ["Rice", "About 8 oz · 2 meals"]]);
});

it("saves a food in a unit that is a whole sentence", async () => {
  const unit = "tablespoons, finely chopped and loosely packed";
  openList(); show(recipe([line(1, "Parsley", { quantity: 2, unit, grams: null, purchaseGrams: null, purchaseConversionStatus: "unknown" })]));
  await press("Add 1 to shopping list");
  const [{ sources, note }] = client.addManualShoppingLine.mock.calls.map((c) => c[4]);
  expect([sources[0].amount.unit, note]).toEqual([unit.slice(0, 40), `About 2 ${unit.slice(0, 40)} · 1 meal`]);
});

it("reads a month's list as this week's shop shows it", async () => {
  const month = { id: "p", startDate: localToday(), endDate: "2999-01-01" }, week = { id: "w", periodId: "p", lineId: "rice", windowStartDate: "2998-01-01", windowEndDate: "2998-01-07", needGrams: 1, confirmedStockGrams: 0, buyGrams: 1, checked: false, note: null, revision: 1 };
  openList();
  client.getShoppingPeriod.mockResolvedValue({ readComplete: true, period: month, purchaseWindows: [week], lines: [shopLine({ id: "rice", name: "Rice, brown", origin: "plan" })] });
  show(recipe([line(2, "Rice, brown")]));
  await press("Add 1 to shopping list");
  expect(written()).toEqual([["Rice, brown", "About 4 oz · 1 meal"]]);
});

it("still says how it went when the servings change while it runs", async () => {
  const now = openList(), save = client.addManualShoppingLine.getMockImplementation()!;
  let land!: () => void;
  client.addManualShoppingLine.mockImplementationOnce(async (...args: unknown[]) => { await new Promise<void>((res) => { land = res; }); return save(...args); }).mockRejectedValueOnce(new Error("no"));
  const r = recipe([line(1, "Carrots"), line(2, "Leeks")]), view = show(r);
  await act(async () => { tap("Add 2 to shopping list"); });
  await vi.waitFor(() => expect(client.addManualShoppingLine).toHaveBeenCalledTimes(2));
  view.rerender(<RecipeToList recipe={r} checked={[]} swaps={noSwaps()} servings={4} />);
  await act(async () => { land(); });
  await vi.waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Added 1 to your shopping list.\nCouldn't add: Leeks."));
  await press("Add 2 to shopping list");
  expect(now()).toEqual([["Carrots", "About 4 oz · 1 meal"], ["Leeks", "About 8 oz · 1 meal"]]);
});

it("says that the swap of a cooked food is weighed cooked", async () => {
  const swaps = noSwaps({ swaps: [{ seq: 2, name: "Quinoa", foodRefId: null }], recheck: vi.fn(async () => ({ version: 1, cleared: false })) });
  show(recipe([line(2, "Cooked rice", { state: "cooked" })]), [], swaps);
  await press("Add 1 to shopping list");
  expect(written()).toEqual([["Quinoa", "About 4 oz cooked · 1 meal"]]);
});

it("starts from a new version's own servings, and never shows a small amount as none", async () => {
  const of = (revisionId: string, servings: number) => <RecipeDetails recipe={recipe([line(1, "Salt", { quantity: 0.25, unit: "tsp" })], { servings, revisionId })} />;
  const { rerender } = render(of("v1", 2));
  await act(async () => { tap("Fewer servings"); });
  expect(screen.getByText("0.13 tsp")).toBeTruthy();
  rerender(of("v2", 2.5));
  expect(screen.getByText("0.25 tsp")).toBeTruthy();
  for (const _ of [1.5, 1]) await act(async () => { tap("Fewer servings"); });
  expect(btn("Fewer servings").disabled).toBe(true);
  expect(screen.getByRole("group", { name: "Servings" }).textContent).toContain("−1+");
});

it("leaves out what the kitchen has, and names it", async () => {
  client.listPantry.mockResolvedValue([pantryRow("Carrots", { confirmedGrams: 500, confirmedAt: new Date().toISOString() }), pantryRow("Chicken", { confirmedGrams: 0, confirmedAt: new Date().toISOString() })]);
  show();
  await press("Add 3 to shopping list");
  expect(names()).toEqual(["Chicken", "Rice, brown"]);
  expect(screen.getByText("Added 2 to your shopping list. Left out, in your kitchen: Carrots.")).toBeTruthy();
});

it("writes nothing and opens no list when all of it is at home", async () => {
  client.listPantry.mockResolvedValue([pantryRow("Carrots", { confirmedGrams: null, confirmedAt: new Date().toISOString() })]);
  show(recipe([line(1, "Carrots")]));
  await press("Add 1 to shopping list");
  expect([names(), client.createShoppingPeriod.mock.calls.length]).toEqual([[], 0]);
  expect(screen.getByText("Left out, in your kitchen: Carrots.")).toBeTruthy();
});

it("names what failed and tries only that again", async () => {
  const now = openList(), save = client.addManualShoppingLine.getMockImplementation()!;
  client.addManualShoppingLine.mockImplementation(async (...args: unknown[]) => { if (args[1] === "Chicken" && client.addManualShoppingLine.mock.calls.length < 4) throw new Error("no"); return save(...args); });
  show();
  await press("Add 3 to shopping list");
  expect(screen.getByRole("alert").textContent).toBe("Added 2 to your shopping list.\nCouldn't add: Chicken.");
  await press("Retry 1 not added");
  expect(names().slice(3)).toEqual(["Chicken"]);
  expect([now().length, screen.queryByRole("alert"), screen.getByText("Added 1 to your shopping list.")]).toEqual([3, null, expect.anything()]);
});

it("does not add against half a list, or without knowing what is at home", async () => {
  openList(); client.getShoppingPeriod.mockResolvedValueOnce({ readComplete: false, lines: [] });
  show();
  await press("Add 3 to shopping list");
  expect([names(), screen.getByRole("alert").textContent]).toEqual([[], LIST_FAILED]);
  client.listPantry.mockRejectedValueOnce(new Error("no"));
  await press("Add 3 to shopping list");
  expect([names(), screen.getByRole("alert").textContent]).toEqual([[], LIST_FAILED]);
});

it("shows a failure and no success offline, then works on the next tap", async () => {
  client.listShoppingPeriods.mockRejectedValueOnce(new TypeError("offline"));
  show();
  await press("Add 3 to shopping list");
  expect(screen.getByRole("alert").textContent).toBe(LIST_FAILED);
  expect(screen.queryByText(/^Added/)).toBeNull();
  expect(btn("Add 3 to shopping list").disabled).toBe(false);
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
  expect(names()).toEqual(["Carrots", "Rice, brown"]);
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
  expect(names()).toEqual([]);
  expect(screen.getByRole("alert").textContent).toBe(mod.LIST_AVOID_CHANGED);
  await press("Add 2 to shopping list");
  expect(names()).toEqual(["Carrots", "Rice, brown"]);
});

it("sends nothing when one food leaves Avoid and another one goes on it, also while the new list is made", async () => {
  avoid("Chicken");
  let land!: () => void;
  client.listShoppingPeriods.mockImplementationOnce(() => new Promise((res) => { land = () => res([]); }));
  show();
  await act(async () => { tap("Add 2 to shopping list"); });
  await vi.waitFor(() => expect(client.listShoppingPeriods).toHaveBeenCalled());
  await act(async () => { avoid("Carrots"); land(); await new Promise((res) => setTimeout(res, 0)); });
  expect([names(), screen.getByRole("alert").textContent]).toEqual([[], mod.LIST_AVOID_CHANGED]);
  cleanup();
  client.createShoppingPeriod.mockImplementationOnce(async () => { avoid("Chicken"); return { id: "new" }; });
  show();
  await press("Add 2 to shopping list");
  expect([names(), screen.getByRole("alert").textContent]).toEqual([[], mod.LIST_AVOID_CHANGED]);
});

it("stops when a food goes on Avoid while the foods are being sent, and says what is on the list", async () => {
  const foods = ["Tofu", "Leeks", "Kale", "Beets", "Corn", "Peas", "Plums"], now = openList(), save = client.addManualShoppingLine.getMockImplementation()!;
  client.addManualShoppingLine.mockImplementation(async (...args: unknown[]) => { await save(...args); if (args[1] !== "Plums") avoid("Plums"); });
  show(recipe(foods.map((name, i) => line(i + 1, name))));
  await press("Add 7 to shopping list");
  expect([now().length, now().some(([name]) => name === "Plums")]).toEqual([5, false]);
  expect(screen.getByRole("alert").textContent).toMatch(new RegExp(`^Added 5 to your shopping list\\.\nCouldn't add: .*Plums.*\\.\n${mod.LIST_STOPPED}$`));
  await press("Add 6 to shopping list");
  expect(now()).toHaveLength(6);
});

it("sends nothing when the recipe goes stale while the add is pending", async () => {
  const { RecipeFreshness } = await import("@/lib/recipes/recipe-freshness");
  let land!: () => void;
  client.listShoppingPeriods.mockImplementationOnce(() => new Promise((res) => { land = () => res([]); }));
  const tree = (stale: boolean) => <RecipeFreshness.Provider value={{ stale }}>
    <RecipeToList recipe={{ ...recipe(), ruleMark: null, ruleMarkRulesKey: phoneRulesKey() }} checked={[]} swaps={noSwaps()} servings={2} />
  </RecipeFreshness.Provider>;
  const { phoneRulesKey } = await import("@/lib/recipes/recipe-freshness");
  const view = render(tree(false));
  await act(async () => { tap("Add 3 to shopping list"); });
  await vi.waitFor(() => expect(client.listShoppingPeriods).toHaveBeenCalled());
  view.rerender(tree(true));
  await act(async () => { land(); await new Promise((res) => setTimeout(res, 0)); });
  expect(names()).toEqual([]);
  expect(screen.getAllByText(mod.LIST_RECHECK)).toHaveLength(1);
});

it("keeps the success message's live region rendered while empty", () => {
  const { container } = show();
  const region = container.querySelector('[aria-live="polite"]')!;
  expect(region.className).not.toContain("empty:hidden");
});
