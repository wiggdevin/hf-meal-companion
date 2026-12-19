import { describe, expect, it } from "vitest";
import { starterChoices, starterDefaultIds, starterFood } from "@/lib/foods/starter";
import { eatenEstimateMeal } from "@/lib/plan/eaten-estimate";
import {
  frozenEatenShare, generatedProteinAvailabilityForDay, planningSlotTarget, resolveDay, scaledSlotTarget,
} from "@/lib/resolve";
import type { FoodComponent, LoggedFood, Store } from "@/lib/types";
import { makePlanStore } from "./_store";

const DATE = "2026-10-03", KCAL = 2100, TICK = `${DATE}T08:00:00Z`;
const RECIPE = { baseMealId: "recipe:big-bowl", title: "Big protein bowl",
  components: [{ name: "Big protein bowl", qty: 1, unit: "whole" as const, role: "free" as const,
    macros: { kcal: 900, protein: 140, carbs: 60, fat: 30 } }] as [FoodComponent] };
function account(): { store: Store; eligible: Set<string> } {
  const rules = { avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [], conditions: [], notes: null };
  const foods = Object.fromEntries(starterDefaultIds(starterChoices([], rules)).map((id) => {
    const f = starterFood(id, "eats"); return [f.id, f];
  }));
  const macros = { kcal: KCAL, protein: 140, carbs: Math.round((KCAL - 140 * 4 - 72 * 9) / 4), fat: 72 };
  const store = makePlanStore(macros, { foods, extra: { onboardedAt: "2026-09-26T12:00:00Z" } });
  return { store, eligible: new Set(Object.keys(store.foods)) };
}
const logged = (slot: LoggedFood["slot"]): LoggedFood => ({
  id: `log-${slot}`, foodId: "oats", name: "Oats with berries", slot, portionLabel: "1 bowl", qty: 1, grams: 250,
  macros: { kcal: 450, protein: 15, carbs: 70, fat: 10 }, at: `${DATE}T08:05:00Z`,
});
const est = (m: { name: string } | null) => /estimate/i.test(m?.name ?? "");
const res = (s: Store, e: Set<string>) => resolveDay(s, DATE, 0, e);
const m1 = (s: Store, e: Set<string>) => res(s, e).slots.find((x) => x.slot === "meal-1")!;

describe("an eaten generated meal", () => {
  it("freezes at its even share, preserves other slots and keeps estimates across failures", () => {
    const { store, eligible } = account();
    const before = res(store, eligible);
    const targets = () => (["meal-2", "meal-3", "meal-4"] as const).map((s) => scaledSlotTarget(store, DATE, "rest", s)?.kcal);
    const open = targets(); store.days[DATE] = { date: DATE, eaten: { "meal-1": TICK } };
    const after = res(store, eligible), b = after.slots.find((s) => s.slot === "meal-1")!;
    expect([est(b.meal), b.eatenAt, b.macros.kcal, targets(),
      after.slots.filter((s) => s.slot !== "meal-1").every((s) => s.meal && s.components.length > 0),
      frozenEatenShare(store, DATE, "rest", "meal-1")?.kcal, planningSlotTarget(store, DATE, "rest", "meal-2")?.kcal,
      scaledSlotTarget(store, DATE, "rest", "meal-1"), planningSlotTarget(store, DATE, "rest", "meal-1")])
      .toEqual([true, TICK, expect.closeTo(KCAL / before.slots.length, 5), open, true,
        expect.closeTo(open[0]!, 5), expect.closeTo(open[0]!, 5), undefined, undefined]);
    const s1 = account();
    s1.store.days[DATE] = { date: DATE, eaten: { "meal-1": TICK, "meal-2": `${DATE}T12:30:00Z` },
      consumedSlots: { "meal-2": RECIPE } };
    const d1 = res(s1.store, s1.eligible), b1 = d1.slots.find((s) => s.slot === "meal-1")!;
    const share = frozenEatenShare(s1.store, DATE, "rest", "meal-1")!;
    expect(b1).toMatchObject({ eaten: true, eatenAt: TICK, components: [], meal: { components: [] } });
    expect([est(b1.meal), share.kcal, b1.macros.kcal, d1.consumed.kcal])
      .toEqual([true, expect.closeTo(KCAL / d1.slots.length, 5), expect.closeTo(share.kcal, 5), Math.round(900 + share.kcal)]);
    s1.store.days[DATE]!.itemOverrides = { "meal-1": { baseMealId: null, components: [], followPlan: true, time: "07:15" } };
    const timed = m1(s1.store, s1.eligible);
    expect([timed.time, timed.eaten, est(timed.meal), timed.macros.kcal > 0]).toEqual(["07:15", true, true, true]);
    const s2 = account();
    for (const f of Object.values(s2.store.foods)) if (f.role === "protein") f.status = "avoid";
    s2.store.days[DATE] = { date: DATE, eaten: { "meal-1": TICK } };
    const d2 = res(s2.store, s2.eligible);
    expect([d2.slots.find((s) => s.slot === "meal-1")!.eaten, d2.slots.find((s) => s.slot === "meal-1")!.macros.kcal > 0,
      d2.slots.filter((s) => s.slot !== "meal-1").every((s) => s.meal === null)]).toEqual([true, true, true]);
    const s3 = account(), slotCount = res(s3.store, s3.eligible).slots.length;
    const proteins = Object.values(s3.store.foods).filter((f) => f.role === "protein");
    const keep = new Set([...new Set(proteins.map((f) => f.name.toLowerCase()))].slice(0, slotCount - 1));
    for (const f of proteins) if (!keep.has(f.name.toLowerCase())) f.status = "avoid";
    expect([res(s3.store, s3.eligible).slots.every((s) => s.meal !== null),
      generatedProteinAvailabilityForDay(s3.store, DATE, s3.eligible)])
      .toEqual([true, { available: slotCount - 1, required: slotCount - 1 }]);
    s3.store.days[DATE] = { date: DATE, eaten: { "meal-1": TICK } };
    const d3 = res(s3.store, s3.eligible);
    expect([est(d3.slots.find((s) => s.slot === "meal-1")!.meal),
      d3.slots.filter((s) => s.slot !== "meal-1").every((s) => s.meal && s.components.length > 0),
      generatedProteinAvailabilityForDay(s3.store, DATE, s3.eligible)])
      .toEqual([true, true, { available: slotCount - 1, required: slotCount - 1 }]);
  });

  it("replaces on real food, clears on untick/clear, labels unknown shares and prefers same-slot logs", () => {
    const { store, eligible } = account();
    const toast: FoodComponent = { name: "Toast", qty: 2, unit: "whole", role: "carb",
      macros: { kcal: 160, protein: 6, carbs: 30, fat: 2 } };
    store.days[DATE] = { date: DATE, eaten: { "meal-1": TICK, "meal-2": `${DATE}T12:30:00Z` },
      consumedSlots: { "meal-2": RECIPE },
      itemOverrides: { "meal-1": { baseMealId: `eaten:${DATE}:meal-1`, components: [toast], followPlan: false } } };
    expect([m1(store, eligible).components.map((p) => p.name), res(store, eligible).consumed.kcal]).toEqual([["Toast"], 1060]);
    store.days[DATE] = { date: DATE, eaten: { "meal-2": `${DATE}T12:30:00Z` }, consumedSlots: { "meal-2": RECIPE },
      itemOverrides: { "meal-1": { baseMealId: `eaten:${DATE}:meal-1`, components: [], followPlan: true, time: "07:15" } } };
    expect(m1(store, eligible)).toMatchObject({ meal: null, eaten: false, time: "07:15" });
    store.days[DATE] = { date: DATE, eaten: { "meal-1": TICK },
      itemOverrides: { "meal-1": { baseMealId: null, components: [], cleared: true } } };
    expect(m1(store, eligible).meal).toBeNull();
    expect([/unknown/i.test(eatenEstimateMeal(DATE, "meal-1", undefined).name),
      est(eatenEstimateMeal(DATE, "meal-1", { kcal: 500, protein: 30, carbs: 50, fat: 15 }))]).toEqual([true, true]);
    store.days[DATE] = { date: DATE, eaten: { "meal-1": TICK, "meal-2": `${DATE}T12:30:00Z` },
      consumedSlots: { "meal-2": RECIPE }, extras: [logged("meal-1")] };
    const same = res(store, eligible), sm1 = same.slots.find((s) => s.slot === "meal-1")!;
    expect([sm1.eaten, sm1.macros.kcal, /log/i.test(sm1.meal?.name ?? ""), same.consumed.kcal]).toEqual([true, 0, true, 1350]);
    for (const slot of ["meal-3", "snack"] as const) {
      store.days[DATE]!.extras = [logged(slot)];
      const other = res(store, eligible), share = frozenEatenShare(store, DATE, "rest", "meal-1")!;
      expect([est(other.slots.find((s) => s.slot === "meal-1")!.meal), other.consumed.kcal])
        .toEqual([true, Math.round(900 + share.kcal + 450)]);
    }
  });
});
