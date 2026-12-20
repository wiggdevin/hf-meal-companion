import { describe, expect, it } from "vitest";
import { composedMealKey, composedMealSignalEvents } from "@/components/signals/composed-meal-signals";
import { currentMealKey, swapOptionKey, swapSignalEvents } from "@/components/signals/swap-sheet-signals";
import type { ComposedMeal } from "@/lib/coach/compose";
import type { Food } from "@/lib/foods";
import type { FoodComponent } from "@/lib/types";
import type { SwapAlternative } from "@/lib/today/swap-alternatives";
const meal = (wish: string, items: Partial<ComposedMeal["items"][number]>[]): ComposedMeal => ({
  wish, slot: "meal-2", totals: { kcal: 180, protein: 15, carbs: 7, fat: 4 },
  target: { kcal: 400, protein: 30, carbs: 40, fat: 10 }, flagged: [], fitsTarget: true,
  items: items.map((item) => ({ name: item.name ?? wish, foodRefId: item.foodRefId ?? crypto.randomUUID(),
    catalogFoodRevisionId: item.catalogFoodRevisionId ?? null, grams: 150, kcalPer100g: 120, proteinPer100g: 10,
    carbsPer100g: 5, fatPer100g: 3, macros: { kcal: 180, protein: 15, carbs: 7, fat: 4 }, verdict: "allowed", ...item,
  })) as ComposedMeal["items"],
}) as ComposedMeal;
const fd = (id: string, catalogFoodId?: number): Food => ({ id, name: id, role: "protein", unit: "oz",
  perUnit: { protein: 7, carbs: 0, fat: 1 }, status: "eats", updatedAt: "2026-10-01T00:00:00Z",
  ...(catalogFoodId ? { catalogFoodId } : {}) });
const opt = (id: string, proteinKey: string, source: SwapAlternative["source"] = "Your foods"): SwapAlternative =>
  ({ id, name: id, source, components: [], macros: { kcal: 400, protein: 30, carbs: 40, fat: 10 }, proteinKey, foodIds: [proteinKey] });
const comp = (name: string, foodKey?: string): FoodComponent =>
  ({ name, qty: 6, unit: "oz", role: "protein", macros: { kcal: 260, protein: 40, carbs: 0, fat: 5 }, ...(foodKey ? { foodKey } : {}) });
const U1 = "food:11111111-1111-4111-8111-111111111111", U2 = "food:22222222-2222-4222-8222-222222222222";
const foods: Record<string, Food> = { "chicken-1": fd("chicken-1"), "salmon-1": fd("salmon-1", 555) };
const turkeyFoods: Record<string, Food> = { ...foods, "turkey-1": fd("turkey-1") };
const turkey = [comp("Turkey", "food:turkey-1")], shown = [opt("plate:a", "chicken-1"), opt("recipe:1", "salmon-1")];
const swap = (over: Partial<Parameters<typeof swapSignalEvents>[0]>) => swapSignalEvents({
  slateId: "s1", currentComponents: turkey, shownOptions: shown, chosenOption: shown[0],
  foods: turkeyFoods, occasion: "dinner", ...over });
describe("composed meal signals", () => {
  it.each([[{ name: "Rice" }, undefined], [{ name: "Rice", foodKey: U1 }, U1], [{ name: "Rice", foodKey: "not-a-real-key" }, undefined]])(
    "composedMealKey(%j) -> %s", (item, exp) => expect(composedMealKey(meal("Rice bowl", [item]))).toBe(exp));
  it("emits only when chosen and slate items carry valid food keys", () => {
    const unkeyed = [meal("Rice bowl", [{ name: "Rice" }]), meal("Chicken plate", [{ name: "Chicken" }])];
    const keyed = [meal("Rice bowl", [{ name: "Rice", foodKey: U1 }]), meal("Chicken plate", [{ name: "Chicken", foodKey: "catalog:42" }])];
    const out = meal("Other", [{ name: "Other", foodKey: U2 }]);
    expect(composedMealSignalEvents({ slateId: "s1", surface: "plan_sheet", kind: "added",
      slate: unkeyed, chosen: unkeyed[0], occasion: "lunch", rankingVersion: "plan-sheet-v1" })).toEqual([]);
    expect(composedMealSignalEvents({ slateId: "s1", surface: "suggestion_card", kind: "picked",
      slate: keyed, chosen: keyed[1], occasion: "dinner", rankingVersion: "suggestion-card-v1" })).toEqual([{
      slateId: "s1", surface: "suggestion_card", kind: "picked", occasion: "dinner", chosenKey: "catalog:42",
      offeredKeys: [U1, "catalog:42"], rankingVersion: "suggestion-card-v1" }]);
    expect(composedMealSignalEvents({ slateId: "s1", surface: "plan_sheet", kind: "not_this",
      slate: keyed, chosen: out, occasion: "lunch", rankingVersion: "plan-sheet-v1" })).toEqual([]);
  });
});
describe("swap sheet signals", () => {
  it.each([[opt("plate:a", "chicken-1"), "food:chicken-1"], [opt("recipe:1", "salmon-1"), "food:salmon-1"],
    [opt("plate:b", "plate:xyz"), undefined], [opt("recipe:2", "gone"), undefined]])(
    "swapOptionKey($id) -> %s", (o, exp) => expect(swapOptionKey(o, foods)).toBe(exp));
  it("reads currentMealKey only from a keyed protein component", () => {
    const rice = { name: "Rice", qty: 1, unit: "cup" as const, role: "carb" as const, macros: { kcal: 200, protein: 4, carbs: 45, fat: 0 } };
    expect([currentMealKey([comp("Chicken", "food:chicken-1"), rice]), currentMealKey([comp("Chicken")])])
      .toEqual(["food:chicken-1", undefined]);
  });
  it("emits swapped_away/picked with shared slate and omits missing sides", () => {
    const offeredKeys = ["food:chicken-1", "food:salmon-1", "food:turkey-1"];
    expect(swap({})).toEqual([
      { slateId: "s1", surface: "swap_sheet", kind: "swapped_away", occasion: "dinner",
        chosenKey: "food:turkey-1", offeredKeys, rankingVersion: "swap-sheet-v1" },
      { slateId: "s1", surface: "swap_sheet", kind: "picked", occasion: "dinner",
        chosenKey: "food:chicken-1", offeredKeys, rankingVersion: "swap-sheet-v1" },
    ]);
    expect(swap({ currentComponents: [comp("Turkey")], foods }).map((e) => e.kind)).toEqual(["picked"]);
    expect(swap({ chosenOption: opt("plate:c", "plate:xyz") }).map((e) => e.kind)).toEqual(["swapped_away"]);
  });
  it("keeps 8 shown options before replaced meal, caps at 8, and uses swap-sheet-v1 for mixed/plate slates", () => {
    const mk = (n: number, p: string) => Array.from({ length: n }, (_, i) => opt(`plate:${i}`, `${p}-${i}`));
    const eight = mk(8, "shown"), many = mk(10, "food");
    const fMap = (xs: SwapAlternative[]) => Object.fromEntries(xs.map((o) => [o.proteinKey, fd(o.proteinKey)]));
    const full = swap({ shownOptions: eight, chosenOption: eight[7], foods: { ...fMap(eight), "turkey-1": fd("turkey-1") } });
    expect(full.find((e) => e.kind === "picked")).toMatchObject({
      chosenKey: "food:shown-7", offeredKeys: eight.map((o) => `food:${o.proteinKey}`) });
    expect(full.some((e) => e.kind === "swapped_away")).toBe(false);
    expect(swap({ currentComponents: [], shownOptions: many, chosenOption: many[0], foods: fMap(many), occasion: "lunch" })[0].offeredKeys)
      .toHaveLength(8);
    const mixed = [opt("plate:a", "chicken-1"), opt("recipe:1", "salmon-1", "Your recipe")];
    const mEv = swap({ shownOptions: mixed, chosenOption: mixed[1] });
    const pEv = swap({ shownOptions: [opt("plate:a", "chicken-1"), opt("plate:b", "salmon-1")] });
    expect([mEv.length, mEv.every((e) => e.rankingVersion === "swap-sheet-v1"), mEv.find((e) => e.kind === "picked")?.chosenKey])
      .toEqual([2, true, "food:salmon-1"]);
    expect([pEv.length, pEv.every((e) => e.rankingVersion === "swap-sheet-v1")]).toEqual([2, true]);
  });
});
