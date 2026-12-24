// @vitest-environment jsdom
/** Phase 20 2a R8 (spec D12): batch prep. Negatives first. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import BatchPrep from "@/components/shopping/BatchPrep";
import { RECIPE_AVOID_CHANGED } from "@/lib/recipes/recipe-freshness";
import type { RecipeCandidate } from "@/lib/recipe-catalog/types";
import { BATCH_EMPTY_COPY, BATCH_STORAGE_COPY, batchMissing, batchSets, perishables } from "@/lib/shopping/batch-prep";
import { haveKeys } from "@/lib/shopping/cook-from-have";
import { ingredient } from "../recipes/fixture";
import { eligible } from "./_s2_plan";

afterEach(cleanup);
const BUNDLED: Record<string, string> = { spinach: "spinach-cooked", "chicken breast": "chicken-breast-roasted",
  eggs: "egg-whole-large", lemon: "lemon", rice: "white-rice-cooked" };
const line = (seq: number, name: string, foodDbId: string | null) => ingredient({ seq, name, foodRefId: null, foodDbId });
const cand = (id: string, names: string[], over: Partial<RecipeCandidate> = {}): RecipeCandidate => ({
  ...eligible({ recipeId: id, revisionId: `${id}-v1`, name: `Recipe ${id}`,
    ingredients: names.map((n, i) => line(i + 1, n, BUNDLED[n.toLowerCase()] ?? null)) }),
  ruleMark: null, ...over,
});
const make = (id: string, lines: ReturnType<typeof line>[]) => ({ ...cand(id, []), ingredients: lines });
const ids = (sets: ReturnType<typeof batchSets>) => sets.map((s) => s.recipes.map((r) => r.recipeId));
const reply = (recipes: RecipeCandidate[]) => ({ recipes, count: recipes.length, limitations: [], ruleFlags: [] });
const props = (recipes: RecipeCandidate[], onAddMissing = vi.fn(async () => undefined)) => ({
  lines: [], pantry: [], today: "2026-12-11", active: true, onAddMissing,
  search: vi.fn(async () => reply(recipes)) as never,
});
const expectHidden = () => {
  expect(screen.queryByText("Recipe a + Recipe b")).toBeNull();
  expect(screen.queryByRole("button", { name: /Add missing/ })).toBeNull();
};

it("leaves tap water out of the missing foods and names a cooked food once, as it is bought", () => {
  const set = { recipes: [make("a", [line(1, "warm water", null), { ...line(2, "cooked lentils", null), state: "cooked" }]),
    make("b", [line(1, "Lentils", null), line(2, "water", null), line(3, "kale", null)])] };
  expect([[], ["name:lentils"], ["name:cooked lentils", "name:kale"]].map((have) => batchMissing(set, new Set(have))))
    .toEqual([["lentils", "kale"], ["kale"], []]);
});

describe("batch prep sets and panel", () => {
  it("excludes shelf-only, disjoint, ineligible, and rule-marked recipes", () => {
    expect([perishables(cand("a", ["rice", "salt", "olive oil"])).size,
      batchSets([cand("a", ["rice", "salt"]), cand("b", ["rice", "salt"])]),
      batchSets([cand("a", ["spinach"]), cand("b", ["chicken breast"])]),
      batchSets([cand("a", ["spinach", "chicken breast"]),
        cand("b", ["spinach", "chicken breast"], { eligibility: { status: "ineligible", reasons: [] } as never }),
        cand("c", ["spinach", "chicken breast"], { ruleMark: { verdict: "unknown", reason: "x" } })])])
      .toEqual([0, [], [], []]);
  });

  it("pairs by bundled id/name, ranks by count then minutes (unknown last), caps at 3, orders prep, and shares keys", () => {
    const sets = batchSets([cand("a", ["spinach", "chicken breast", "rice"]),
      cand("rice-only", ["rice", "salt"]), cand("b", ["Chicken breast", "Spinach", "garlic"])]);
    const bundled = batchSets([make("a", [line(1, "carrots, diced", "carrot-raw"), line(2, "tomato, diced", "tomato-raw")]),
      make("b", [line(1, "Carrots", "carrot-raw"), line(2, "tomato", "tomato-raw")])]);
    expect([ids(sets), sets[0].shared, ids(bundled), bundled[0].shared,
      ids(batchSets([make("c", [line(1, "garlic", null)]), make("d", [line(1, " Garlic ", null)])]))])
      .toEqual([[["a", "b"]], ["spinach", "chicken breast"], [["a", "b"]], ["carrots, diced", "tomato, diced"], [["c", "d"]]]);
    const ranked = batchSets([cand("slow", ["spinach"], { totalMinutes: 90 }), cand("fast", ["spinach"], { totalMinutes: 10 }),
      cand("mid", ["spinach"], { totalMinutes: 20 }), cand("x", ["chicken breast"], { totalMinutes: 30 }),
      cand("y", ["chicken breast"], { totalMinutes: 40 })]);
    const triples = batchSets(["a", "b", "c"].map((id) => cand(id, ["spinach", "chicken breast", "eggs"])));
    expect([ids(ranked), ranked.map((s) => s.totalMinutes), ids(triples), triples.map((s) => s.shared.length),
      ids(batchSets([cand("u", ["spinach"], { totalMinutes: null }), cand("v", ["spinach"], { totalMinutes: 50 }),
        cand("w", ["spinach"], { totalMinutes: 60 })])),
      batchSets(Array.from({ length: 10 }, (_, i) => cand(`r${i}`, ["spinach"], { totalMinutes: i + 1 }))).length])
      .toEqual([[["fast", "mid"], ["x", "y"], ["slow", "fast"]], [30, 70, 100],
        [["a", "b"], ["a", "c"], ["b", "c"]], [3, 3, 3], [["v", "w"], ["u", "v"], ["u", "v", "w"]], 3]);
    const [ordered] = batchSets([cand("short", ["spinach"], { totalMinutes: 15, activeMinutes: 10 }),
      cand("long", ["spinach"], { totalMinutes: 60, activeMinutes: null })]);
    expect(ordered.prepOrder.map((s) => [s.recipe.recipeId, s.activeMinutes])).toEqual([["long", null], ["short", 10]]);
    const [garlic] = batchSets([cand("a", ["spinach", "garlic"]), cand("b", ["spinach", "garlic", "lemon"])]);
    const [pair] = batchSets([make("a", [line(1, "carrots, diced", "carrot-raw"), line(2, "spinach", "spinach-cooked")]),
      make("b", [line(1, "Carrots", "carrot-raw"), line(2, "spinach", "spinach-cooked")])]);
    const byRef = (id: string, name: string) => cand(id, [], { ingredients: [ingredient({ seq: 1, name,
      foodRefId: "ref-kale", foodDbId: null, catalogFoodName: "Kale, raw" })] });
    const [kale] = batchSets([byRef("k1", "kale, chopped"), byRef("k2", "Lacinato kale")]);
    expect([batchMissing(garlic, new Set(["name:garlic"])), pair.shared, batchMissing(pair, new Set()),
      batchMissing(pair, haveKeys({ lines: [{ name: "Baby carrots", checked: false,
        identity: { foodRefId: null, foodDbId: "carrot-raw" } as never }], pantry: [], today: "2026-12-11" })),
      kale.shared, batchMissing(kale, new Set()), batchMissing(kale, new Set(["ref:ref-kale"]))])
      .toEqual([["spinach", "lemon"], ["carrots, diced", "spinach"], ["carrots, diced", "spinach"],
        ["spinach"], ["kale, chopped"], ["kale, chopped"], []]);
  });

  it("handles empty state, active-gated limit-64 read, rule re-read/stale-key hiding, and Add missing", async () => {
    render(createElement(BatchPrep, props([cand("a", ["rice"]), cand("b", ["salt"])])));
    expect(await screen.findByText(BATCH_EMPTY_COPY)).toBeTruthy();
    expect(screen.queryByText(BATCH_STORAGE_COPY)).toBeNull();
    cleanup();
    const inactive = props([]);
    render(createElement(BatchPrep, { ...inactive, active: false }));
    expect(inactive.search).not.toHaveBeenCalled();
    cleanup();
    const active = props([]);
    render(createElement(BatchPrep, active));
    await waitFor(() => expect(active.search).toHaveBeenCalledTimes(1));
    expect((active.search as unknown as { mock: { calls: unknown[][] } }).mock.calls[0][0]).toEqual({ query: "", limit: 64 });
    cleanup();
    const [add, shared] = [vi.fn(async () => undefined), [cand("a", ["spinach"]), cand("b", ["spinach"])]];
    const search = vi.fn().mockResolvedValueOnce(reply(shared)).mockResolvedValueOnce(reply([shared[0]]));
    render(createElement(BatchPrep, { ...props([]), search: search as never }));
    expect(await screen.findByText("Recipe a + Recipe b")).toBeTruthy();
    act(() => { window.dispatchEvent(new Event(RECIPE_AVOID_CHANGED)); });
    expectHidden();
    expect(screen.getByText("Checking against your updated food rules…")).toBeTruthy();
    expect(await screen.findByText(BATCH_EMPTY_COPY, undefined, { timeout: 2000 })).toBeTruthy();
    expect(search).toHaveBeenCalledTimes(2);
    cleanup();
    const staleSearch = vi.fn().mockResolvedValueOnce(reply(shared.map((r) => ({ ...r, ruleMarkRulesKey: "older-rules" }))))
      .mockResolvedValueOnce(reply(shared));
    render(createElement(BatchPrep, { ...props([]), search: staleSearch as never }));
    expect(await screen.findByText("Checking against your updated food rules…")).toBeTruthy();
    expectHidden(); expect(screen.queryByText(BATCH_EMPTY_COPY)).toBeNull();
    act(() => { window.dispatchEvent(new Event(RECIPE_AVOID_CHANGED)); });
    expect(await screen.findByText("Recipe a + Recipe b", undefined, { timeout: 2000 })).toBeTruthy();
    expect(staleSearch).toHaveBeenCalledTimes(2);
    cleanup();
    render(createElement(BatchPrep, props([cand("a", ["spinach", "chicken breast"], { totalMinutes: 20, activeMinutes: 10 }),
      cand("b", ["spinach", "chicken breast", "lemon"], { totalMinutes: 45, activeMinutes: null })], add)));
    expect(await screen.findByText("Recipe a + Recipe b")).toBeTruthy();
    expect(screen.getByText("Shared: spinach, chicken breast")).toBeTruthy();
    expect(screen.getByRole("list", { name: "Prep order" }).textContent).toBe("Recipe b · time not givenRecipe a · 10 min active");
    expect(screen.getByText(BATCH_STORAGE_COPY)).toBeTruthy();
    expect(BATCH_STORAGE_COPY).toBe("Plans reuse a prepared batch for at most three days. Follow each recipe's storage instructions.");
    fireEvent.click(screen.getByRole("button", { name: "Add missing for Recipe a + Recipe b to list" }));
    await waitFor(() => expect(add).toHaveBeenCalledWith(["spinach", "chicken breast", "lemon"]));
  });
});
