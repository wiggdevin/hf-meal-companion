/** #21: server and client partial-recipe derivation, preferring recorded item flags over current revisions. */
import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { judgePartialItems, partialRecipeCoverageByRef, partialRecipeItems } from "@/lib/server/log-recipe-coverage";

vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({}) }));
const { partialRecipeRefIds } = await import("@/lib/recipes-client");
const { rowNutritionPartial } = await import("@/lib/log/partial-mark");
const { dayHasPartialNutrition } = await import("@/lib/resolve");

type Rows = Record<string, Record<string, unknown>[]>;
const marksOf = async (...a: Parameters<typeof partialRecipeItems>) => (await partialRecipeItems(...a)).marks;
const db = (rows: Rows, fail?: string): SupabaseClient => ({
  from: (t: string) => ({ select: () => ({ in: async (_c: string, ids: string[]) => fail === t
    ? { data: null, error: new Error(`${t} unreadable`) }
    : { data: (rows[t] ?? []).filter((r) => ids.includes(r.id as string)), error: null } }) }),
}) as unknown as SupabaseClient;
const rows: Rows = {
  food_refs: [{ id: "ref-partial", user_food_id: "recipe-partial" }, { id: "ref-whole", user_food_id: "recipe-whole" },
    { id: "ref-catalog", user_food_id: null }, { id: "ref-custom", user_food_id: "custom-food" }],
  recipes: [
    { id: "recipe-partial", rev: 2, recipe_revisions: [
      { rev: 1, nutrients_per_serving: { energy_kcal: 80, coverage: 1 } },
      { rev: 2, nutrients_per_serving: { energy_kcal: 50, coverage: 0.5 } }] },
    { id: "recipe-whole", rev: 1, recipe_revisions: [{ rev: 1, nutrients_per_serving: { energy_kcal: 200, coverage: 1 } }] },
  ],
};

describe("partial recipes (server & client)", () => {
  it("names partial current revisions, treats missing/stale rev as 0, keeps item metadata, handles errors", async () => {
    expect(await marksOf(db(rows), [{ food_ref_id: "ref-catalog" }, { food_ref_id: "ref-partial" },
      { food_ref_id: "ref-whole" }, { food_ref_id: "ref-custom" }]))
      .toEqual([{ path: "items.1", item_id: null, seq: null, food_ref_id: "ref-partial", coverage: 0.5, source: "derived" }]);
    const noCov = { ...rows, recipes: [{ id: "recipe-whole", rev: 1,
      recipe_revisions: [{ rev: 1, nutrients_per_serving: { energy_kcal: 200 } }] }] };
    const stale = { ...rows, recipes: [{ id: "recipe-partial", rev: 3,
      recipe_revisions: [{ rev: 1, nutrients_per_serving: { coverage: 1 } }] }] };
    expect([
      await marksOf(db(noCov), [{ food_ref_id: "ref-whole" }]),
      await partialRecipeCoverageByRef(db(stale), ["ref-partial"]),
      await marksOf(db(rows, "recipes"), [{ food_ref_id: "ref-catalog" }]),
      await marksOf(db(rows), [{ id: "item-9", seq: 3, food_ref_id: "ref-partial" }]),
    ]).toEqual([
      [{ path: "items.0", item_id: null, seq: null, food_ref_id: "ref-whole", coverage: 0, source: "derived" }],
      new Map([["ref-partial", 0]]), [],
      [{ path: "items.0", item_id: "item-9", seq: 3, food_ref_id: "ref-partial", coverage: 0.5, source: "derived" }],
    ]);
    const withKinds = { ...rows, food_refs: [
      { id: "ref-partial", user_food_id: "recipe-partial", user_foods: { kind: "recipe" } },
      { id: "ref-custom", user_food_id: "custom-food", user_foods: { kind: "custom" } }] };
    const noRefs = await partialRecipeItems(db(rows, "food_refs"),
      [{ food_ref_id: "ref-partial" }, { food_ref_id: "ref-catalog" }, { food_ref_id: "ref-whole", nutrition_partial: true }]);
    expect([
      (await marksOf(db(rows, "recipes"), [{ food_ref_id: "ref-partial" }, { food_ref_id: "ref-catalog" }]))
        .map((m) => [m.food_ref_id, m.source]),
      (await marksOf(db(withKinds, "recipes"), [{ food_ref_id: "ref-partial" }, { food_ref_id: "ref-custom" }]))
        .map((m) => [m.food_ref_id, m.source]),
      noRefs.unchecked, noRefs.marks.map((m) => [m.food_ref_id, m.source]),
      await partialRecipeCoverageByRef(db(rows), ["ref-partial", "ref-whole"]),
    ]).toEqual([[["ref-partial", "unchecked"]], [["ref-partial", "unchecked"]],
      true, [["ref-whole", "recorded"]], new Map([["ref-partial", 0.5]])]);
    await expect(partialRecipeCoverageByRef(db(rows, "recipes"), ["ref-partial"])).rejects.toThrow("recipe coverage unreadable");
    await expect(judgePartialItems(db(rows, "recipes"), [{ food_ref_id: "ref-partial" }], { onError: "throw" }))
      .rejects.toThrow("recipes unreadable");
    expect([
      await judgePartialItems(db(rows), [
        { food_ref_id: "ref-whole", nutrition_partial: true }, { food_ref_id: "ref-partial", nutrition_partial: false },
        { food_ref_id: "ref-partial", nutrition_partial: null }, { food_ref_id: "ref-catalog" },
      ], { onError: "throw" }),
      await judgePartialItems(db(rows, "recipes"), [{ food_ref_id: "ref-partial", nutrition_partial: true }], { onError: "throw" }),
      await marksOf(db(rows), [{ id: "i1", seq: 0, food_ref_id: "ref-whole", nutrition_partial: true }]),
    ]).toEqual([
      [{ source: "recorded", coverage: null }, null, { source: "derived", coverage: 0.5 }, null],
      [{ source: "recorded", coverage: null }],
      [{ path: "items.0", item_id: "i1", seq: 0, food_ref_id: "ref-whole", coverage: null, source: "recorded" }],
    ]);
  });

  it("derives phone-side partial refs and prefers recorded flags on pulled rows", () => {
    const refs = partialRecipeRefIds([
      { id: "r1", food_ref_id: "ref-partial", nutrients_per_serving: { energy_kcal: 50, coverage: 0.5 } },
      { id: "r2", food_ref_id: "ref-whole", nutrients_per_serving: { energy_kcal: 200, coverage: 1 } },
      { id: "r3", nutrients_per_serving: { coverage: 0.2 } },
      { id: "r4", food_ref_id: "ref-gone", deleted_at: "2026-10-01T00:00:00Z", nutrients_per_serving: { coverage: 0.2 } },
    ]);
    const day = (ms: (boolean | undefined)[]) =>
      ({ extras: ms.map((nutritionPartial, i) => ({ id: `e${i}`, nutritionPartial })) }) as never;
    const mixed = { items: [{ food_ref_id: "ref-whole", nutrition_partial: false },
      { food_ref_id: "ref-partial", nutrition_partial: null }] };
    const p = (food_ref_id: string, nutrition_partial?: boolean) => ({ items: [{ food_ref_id, nutrition_partial }] });
    expect([
      refs, rowNutritionPartial({ items: [{ food_ref_id: "ref-whole" }, { food_ref_id: "ref-partial" }] }, refs),
      rowNutritionPartial(p("ref-whole"), refs), rowNutritionPartial(p("ref-partial"), null),
      dayHasPartialNutrition(day([undefined, true])), dayHasPartialNutrition(day([undefined, undefined])),
      rowNutritionPartial(p("unknown-ref", true), null), rowNutritionPartial(p("unknown-ref", true), new Set()),
      rowNutritionPartial(p("ref-partial", false), new Set(["ref-partial"])), rowNutritionPartial(p("ref-partial", false), null),
      rowNutritionPartial(mixed, new Set(["ref-partial"])), rowNutritionPartial(mixed, new Set()), rowNutritionPartial(mixed, null),
    ]).toEqual([new Set(["ref-partial", "ref-gone"]), true, false, null, true, false, true, true, false, false, true, false, null]);
  });
});
