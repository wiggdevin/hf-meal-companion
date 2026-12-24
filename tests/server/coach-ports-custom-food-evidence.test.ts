import { expect, it, vi } from "vitest";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { searchExactUserFoods } from "@/lib/server/coach-ports";
import { makeQueryBuilder } from "./_helpers";
const TEXT = "Water, sugar, salt, dried beans.";
const BASE = { id: "user-food-1", name: "Grandma's chili", brand: null, per_100g: { energy_kcal: 200 },
  allergen_tags: [], rev: 1, ingredients_text: TEXT };
const admin = (row: Record<string, unknown>) => ({
  from: (t: string) => makeQueryBuilder((s) =>
    ({ data: s.mode === "maybeSingle" ? null : t === "user_foods" ? [row] : [], error: null }), t),
  rpc: vi.fn(async () => ({ data: "ref-1", error: null })),
}) as never;
it.each([
  ["custom food text is not a label and stays unpackaged", { ...BASE, kind: "custom" }, "chili",
    { ingredientsText: TEXT, ingredientsTextIsLabel: false, packaged: false }],
  ["label scan text stays eligible as a label", { ...BASE, kind: "label_scan" }, "chili",
    { ingredientsText: TEXT, ingredientsTextIsLabel: true }],
  ["label scan is marked packaged regardless of brand",
    { ...BASE, name: "Chicken breast", kind: "label_scan" }, "chicken breast", { packaged: true }],
])("searchExactUserFoods: %s", async (_label, row, query, expected) => {
  expect(await searchExactUserFoods(admin(row), "u1", query, async () => EMPTY_PROFILE)).toMatchObject([expected]);
});
