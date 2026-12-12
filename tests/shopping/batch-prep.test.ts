// @vitest-environment jsdom
/** Phase 20 2a R8 (spec D12): batch prep. Negatives first. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { RECIPE_AVOID_CHANGED } from "@/lib/recipes/recipe-freshness";
import BatchPrep from "@/components/shopping/BatchPrep";
import { BATCH_EMPTY_COPY, BATCH_STORAGE_COPY, batchMissing, batchSets, perishables } from "@/lib/shopping/batch-prep";
import type { RecipeCandidate } from "@/lib/recipe-catalog/types";
import { haveKeys } from "@/lib/shopping/cook-from-have";
import { ingredient, recipe } from "../recipes/fixture";

afterEach(cleanup);
/** Bundled food ids by line name, as the published recipes carry them (lib/recipe-catalog/pilot.ts). */
const BUNDLED: Record<string, string> = { spinach: "spinach-cooked", "chicken breast": "chicken-breast-roasted",
  eggs: "egg-whole-large", lemon: "lemon", rice: "white-rice-cooked" };
const candidate = (id: string, names: string[], over: Partial<RecipeCandidate> = {}): RecipeCandidate => ({
  ...recipe({ recipeId: id, revisionId: `${id}-v1`, name: `Recipe ${id}`,
    ingredients: names.map((name, i) => ingredient({ seq: i + 1, name, foodRefId: null,
      foodDbId: BUNDLED[name.toLowerCase()] ?? null })) }),
  eligibility: { status: "eligible", reasons: [] }, ruleMark: null, ...over,
});
const line = (seq: number, name: string, foodDbId: string | null) => ingredient({ seq, name, foodRefId: null, foodDbId });
const make = (id: string, lines: ReturnType<typeof line>[]) => ({ ...candidate(id, []), ingredients: lines });
const ids = (sets: ReturnType<typeof batchSets>) => sets.map((set) => set.recipes.map((r) => r.recipeId));

describe("no set without a shared perishable", () => {
  it("shelf foods shared alone make no set", () => {
    expect(perishables(candidate("a", ["rice", "salt", "olive oil"])).size).toBe(0);
    expect(batchSets([candidate("a", ["rice", "salt"]), candidate("b", ["rice", "salt"])])).toEqual([]);
  });

  it("no shared perishable gives no set", () => {
    expect(batchSets([candidate("a", ["spinach"]), candidate("b", ["chicken breast"])])).toEqual([]);
  });

  it("an ineligible or rule-marked recipe never joins a set", () => {
    const sets = batchSets([
      candidate("a", ["spinach", "chicken breast"]),
      candidate("b", ["spinach", "chicken breast"], { eligibility: { status: "ineligible", reasons: [] } as never }),
      candidate("c", ["spinach", "chicken breast"], { ruleMark: { verdict: "unknown", reason: "x" } }),
    ]);
    expect(sets).toEqual([]);
  });
});

describe("sets", () => {
  it("pairs two recipes that share spinach and chicken", () => {
    const sets = batchSets([
      candidate("a", ["spinach", "chicken breast", "rice"]),
      candidate("rice-only", ["rice", "salt"]),
      candidate("b", ["Chicken breast", "Spinach", "garlic"]),
    ]);
    expect(ids(sets)).toEqual([["a", "b"]]);
    expect(sets[0].shared).toEqual(["spinach", "chicken breast"]);
  });

  it("two line names of one bundled food are one shared perishable; without an id, names must match", () => {
    const sets = batchSets([
      make("a", [line(1, "carrots, diced", "carrot-raw"), line(2, "tomato, diced", "tomato-raw")]),
      make("b", [line(1, "Carrots", "carrot-raw"), line(2, "tomato", "tomato-raw")]),
    ]);
    expect(ids(sets)).toEqual([["a", "b"]]);
    expect(sets[0].shared).toEqual(["carrots, diced", "tomato, diced"]);
    const byName = batchSets([make("c", [line(1, "garlic", null)]), make("d", [line(1, " Garlic ", null)])]);
    expect(ids(byName)).toEqual([["c", "d"]]);
  });

  it("ranks by shared count, then total minutes, then server order, and shows the first three (D12 as written)", () => {
    const sets = batchSets([
      candidate("slow", ["spinach"], { totalMinutes: 90 }),
      candidate("fast", ["spinach"], { totalMinutes: 10 }),
      candidate("mid", ["spinach"], { totalMinutes: 20 }),
      candidate("x", ["chicken breast"], { totalMinutes: 30 }),
      candidate("y", ["chicken breast"], { totalMinutes: 40 }),
    ]);
    // fast+mid (30) < x+y (70) < slow+fast (100): a recipe may sit in two shown sets (Sol WARN 15).
    expect(ids(sets)).toEqual([["fast", "mid"], ["x", "y"], ["slow", "fast"]]);
    expect(sets.map((set) => set.totalMinutes)).toEqual([30, 70, 100]);
  });

  it("a triple shares no more than its pairs and takes longer, so its pairs rank first; an unknown time sorts last", () => {
    const three = batchSets([
      candidate("a", ["spinach", "chicken breast", "eggs"]),
      candidate("b", ["spinach", "chicken breast", "eggs"]),
      candidate("c", ["spinach", "chicken breast", "eggs"]),
    ]);
    expect(ids(three)).toEqual([["a", "b"], ["a", "c"], ["b", "c"]]);
    expect(three.map((set) => set.shared.length)).toEqual([3, 3, 3]);
    // With an unknown time a triple can outrank a pair of the same time by server order.
    const withTriple = batchSets([
      candidate("u", ["spinach"], { totalMinutes: null }),
      candidate("v", ["spinach"], { totalMinutes: 50 }),
      candidate("w", ["spinach"], { totalMinutes: 60 }),
    ]);
    expect(ids(withTriple)).toEqual([["v", "w"], ["u", "v"], ["u", "v", "w"]]);
  });

  it("shows at most three sets", () => {
    const many = Array.from({ length: 10 }, (_, i) => candidate(`r${i}`, ["spinach"], { totalMinutes: i + 1 }));
    expect(batchSets(many)).toHaveLength(3);
  });

  it("prep order is longest total first, with active minutes or no time", () => {
    const [set] = batchSets([
      candidate("short", ["spinach"], { totalMinutes: 15, activeMinutes: 10 }),
      candidate("long", ["spinach"], { totalMinutes: 60, activeMinutes: null }),
    ]);
    expect(set.prepOrder.map((step) => [step.recipe.recipeId, step.activeMinutes])).toEqual([["long", null], ["short", 10]]);
  });

  it("missing lists required ingredients not had, once", () => {
    const [set] = batchSets([candidate("a", ["spinach", "garlic"]), candidate("b", ["spinach", "garlic", "lemon"])]);
    expect(batchMissing(set, new Set(["name:garlic"]))).toEqual(["spinach", "lemon"]);
  });

  it("one food key for sharing, Add missing and the had check (Sol WARN 16)", () => {
    // Two names of one bundled food are one missing item, as they are one shared perishable.
    const pair = [
      make("a", [line(1, "carrots, diced", "carrot-raw"), line(2, "spinach", "spinach-cooked")]),
      make("b", [line(1, "Carrots", "carrot-raw"), line(2, "spinach", "spinach-cooked")]),
    ];
    const [set] = batchSets(pair);
    expect(set.shared).toEqual(["carrots, diced", "spinach"]);
    expect(batchMissing(set, new Set())).toEqual(["carrots, diced", "spinach"]);
    // A list line held under the bundled id counts as had whatever its name.
    expect(batchMissing(set, haveKeys({ lines: [{ name: "Baby carrots", checked: false,
      identity: { foodRefId: null, foodDbId: "carrot-raw" } as never }], pantry: [], today: "2026-12-11" })))
      .toEqual(["spinach"]);
    // Without a bundled id, the food ref joins two names of one food.
    const byRef = (id: string, name: string) => candidate(id, [], { ingredients: [ingredient({ seq: 1, name,
      foodRefId: "ref-kale", foodDbId: null, catalogFoodName: "Kale, raw" })] });
    const [kale] = batchSets([byRef("k1", "kale, chopped"), byRef("k2", "Lacinato kale")]);
    expect(kale.shared).toEqual(["kale, chopped"]);
    expect(batchMissing(kale, new Set())).toEqual(["kale, chopped"]);
    expect(batchMissing(kale, new Set(["ref:ref-kale"]))).toEqual([]);
  });
});

describe("BatchPrep panel", () => {
  const props = (recipes: RecipeCandidate[], onAddMissing = vi.fn(async () => undefined)) => ({
    lines: [], pantry: [], today: "2026-12-11", active: true, onAddMissing,
    search: vi.fn(async () => ({ recipes, count: recipes.length, limitations: [], ruleFlags: [] })) as never,
  });

  it("says when no batch is found", async () => {
    render(createElement(BatchPrep, props([candidate("a", ["rice"]), candidate("b", ["salt"])])));
    expect(await screen.findByText(BATCH_EMPTY_COPY)).toBeTruthy();
    expect(screen.queryByText(BATCH_STORAGE_COPY)).toBeNull();
  });

  it("reads once with limit 64, not before the panel is active", async () => {
    const inactive = props([]);
    render(createElement(BatchPrep, { ...inactive, active: false }));
    expect(inactive.search).not.toHaveBeenCalled();
    cleanup();
    const active = props([]);
    render(createElement(BatchPrep, active));
    await waitFor(() => expect(active.search).toHaveBeenCalledTimes(1));
    expect((active.search as unknown as { mock: { calls: unknown[][] } }).mock.calls[0][0]).toEqual({ query: "", limit: 64 });
  });

  it("hides the sets while a rule change is re-read, then shows the fresh answer", async () => {
    const shared = [candidate("a", ["spinach"]), candidate("b", ["spinach"])];
    const search = vi.fn()
      .mockResolvedValueOnce({ recipes: shared, count: 2, limitations: [], ruleFlags: [] })
      .mockResolvedValueOnce({ recipes: [shared[0]], count: 1, limitations: [], ruleFlags: [] });
    render(createElement(BatchPrep, { ...props([]), search: search as never }));
    expect(await screen.findByText("Recipe a + Recipe b")).toBeTruthy();
    act(() => { window.dispatchEvent(new Event(RECIPE_AVOID_CHANGED)); });
    expect(screen.queryByText("Recipe a + Recipe b")).toBeNull();
    expect(screen.queryByRole("button", { name: /Add missing/ })).toBeNull();
    expect(screen.getByText("Checking against your updated food rules…")).toBeTruthy();
    expect(await screen.findByText(BATCH_EMPTY_COPY, undefined, { timeout: 2000 })).toBeTruthy();
    expect(search).toHaveBeenCalledTimes(2);
  });

  it("an answer judged under other rules than the phone's shows nothing and offers no Add missing (Sol WARN 14)", async () => {
    const shared = [candidate("a", ["spinach"]), candidate("b", ["spinach"])];
    const stamped = shared.map((recipe) => ({ ...recipe, ruleMarkRulesKey: "older-rules" }));
    const search = vi.fn()
      .mockResolvedValueOnce({ recipes: stamped, count: 2, limitations: [], ruleFlags: [] })
      .mockResolvedValueOnce({ recipes: shared, count: 2, limitations: [], ruleFlags: [] });
    render(createElement(BatchPrep, { ...props([]), search: search as never }));
    expect(await screen.findByText("Checking against your updated food rules…")).toBeTruthy();
    expect(screen.queryByText("Recipe a + Recipe b")).toBeNull();
    expect(screen.queryByRole("button", { name: /Add missing/ })).toBeNull();
    expect(screen.queryByText(BATCH_EMPTY_COPY)).toBeNull();
    // Its own re-read waits 30 s; a rule signal re-reads now, and a judged answer shows.
    act(() => { window.dispatchEvent(new Event(RECIPE_AVOID_CHANGED)); });
    expect(await screen.findByText("Recipe a + Recipe b", undefined, { timeout: 2000 })).toBeTruthy();
    expect(search).toHaveBeenCalledTimes(2);
  });

  it("shows a set with the shared perishables, prep order, storage words and Add missing", async () => {
    const add = vi.fn(async () => undefined);
    render(createElement(BatchPrep, props([
      candidate("a", ["spinach", "chicken breast"], { totalMinutes: 20, activeMinutes: 10 }),
      candidate("b", ["spinach", "chicken breast", "lemon"], { totalMinutes: 45, activeMinutes: null }),
    ], add)));
    expect(await screen.findByText("Recipe a + Recipe b")).toBeTruthy();
    expect(screen.getByText("Shared: spinach, chicken breast")).toBeTruthy();
    const order = screen.getByRole("list", { name: "Prep order" }).textContent;
    expect(order).toBe("Recipe b · time not givenRecipe a · 10 min active");
    expect(screen.getByText(BATCH_STORAGE_COPY)).toBeTruthy();
    expect(BATCH_STORAGE_COPY).toBe("Plans reuse a prepared batch for at most three days. Follow each recipe's storage instructions.");
    fireEvent.click(screen.getByRole("button", { name: "Add missing for Recipe a + Recipe b to list" }));
    await waitFor(() => expect(add).toHaveBeenCalledWith(["spinach", "chicken breast", "lemon"]));
  });
});
