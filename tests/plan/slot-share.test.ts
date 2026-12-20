import { describe, expect, it } from "vitest";
import { EATEN_LOGGED_NAME } from "@/lib/plan/eaten-estimate";
import { remainingPool } from "@/lib/plan/slot-share";
import {
  frozenEatenShare, loggedOutsideSlots, planningSlotTarget, ratiosFor, resolveDay, scaledSlotTarget,
} from "@/lib/resolve";
import { clearMeal } from "@/lib/today/meal-actions";
import type { LoggedFood, Macros, SlotId, SlotOverride, Store } from "@/lib/types";
import {
  makeComp, makeLog, makePlanStore, mulberry32, restSlots, savedOverride, slotKcal, sumMacros, ZERO_MACROS,
} from "./_store";

const D3 = "2026-10-03", D4 = "2026-10-04";
const DAY: Macros = { kcal: 2000, protein: 150, carbs: 200, fat: 66 };
const TRAINING: Macros = { kcal: 2059, protein: 195, carbs: 196, fat: 55 };
const REST: Macros = { kcal: 1891, protein: 195, carbs: 154, fat: 55 };
const part = (name: string, qty: number, macros: Macros) => makeComp(name, macros.kcal, { qty, unit: "g", macros });
const OWNER_OVERRIDES: Partial<Record<SlotId, SlotOverride>> = {
  "meal-1": savedOverride([part("whey protein powder", 62, { kcal: 218, protein: 48.4, carbs: 3.9, fat: 1 }),
    part("almond butter", 16, { kcal: 106, protein: 3.4, carbs: 3, fat: 8.9 }),
    part("oat milk", 488, { kcal: 220, protein: 3.2, carbs: 26.2, fat: 11.4 })], "Whey protein shake"),
  "meal-2": savedOverride([part("Eggs, large", 460, { kcal: 662, protein: 58, carbs: 3.7, fat: 46 }),
    part("Jasmine rice, cooked", 219, { kcal: 278, protein: 5.5, carbs: 62.4, fat: 0.7 })], "Eggs & Jasmine rice"),
  "meal-3": savedOverride([part("Scallops, cooked", 258, { kcal: 292, protein: 52.9, carbs: 13.7, fat: 2.8 }),
    part("Sweet potato, peeled & cooked", 273, { kcal: 246, protein: 5.5, carbs: 56, fat: 0 }),
    part("Avocado mayo", 27, { kcal: 191, protein: 0, carbs: 0, fat: 21.2 })], "Scallops, Sweet potato & Avocado mayo"),
};
function owner(): Store {
  const store = makePlanStore(REST, { meals: 4, weekdays: [1, 3, 4, 5], extra: {
    activeTargetProfile: { revision: 40, training: TRAINING, rest: REST, inputs: { trainingWeekdays: [1, 3, 4, 5] },
      pins: { trainingKcal: 2059, restKcal: 1891, proteinG: 195 } } as Store["settings"]["activeTargetProfile"] } });
  store.days[D4] = { date: D4, itemOverrides: structuredClone(OWNER_OVERRIDES) };
  return store;
}
function expectConsistent(target: Macros | undefined) {
  expect(target).toBeDefined();
  for (const v of [target!.kcal, target!.protein, target!.carbs, target!.fat]) expect(v).toBeGreaterThanOrEqual(0);
  expect(target!.kcal + 1e-6).toBeGreaterThanOrEqual(4 * target!.protein + 4 * target!.carbs + 9 * target!.fat);
}
const gummy = (id: string, kcal: number, slot?: LoggedFood["slot"]) =>
  makeLog(id, D3, kcal, slot, { name: "Gummy worms", macros: { kcal, protein: 0, carbs: kcal / 4, fat: 0 } });

describe("slot shares and single remaining pool consistency", () => {
  it("handles extras, eaten-slot logs, clamps, skipped meals and planning targets", () => {
    const store = makePlanStore(DAY), slots = restSlots(store, D3);
    const k3 = (slot: SlotId) => slotKcal(store, D3, slot);
    const p3 = (slot: SlotId) => planningSlotTarget(store, D3, "rest", slot);
    expect(k3(slots[0])).toBeCloseTo(DAY.kcal / slots.length, 5);
    store.days[D3] = { date: D3, extras: [gummy("e1", 160), gummy("e2", 40, "snack")] };
    for (const s of slots) expect(k3(s)).toBeCloseTo((DAY.kcal - 200) / slots.length, 5);
    const day = resolveDay(store, D3);
    expect(slots.reduce((a, s) => a + (k3(s) ?? 0), 0)).toBeCloseTo(day.targets!.kcal - day.consumed.kcal, 0);
    store.days[D3] = { date: D3, extras: [gummy("e1", 300, slots[1])] };
    expect(k3(slots[0])).toBeCloseTo((DAY.kcal - 300) / slots.length, 5);
    for (const itemOverrides of [undefined, { [slots[0]]: savedOverride([], EATEN_LOGGED_NAME) }]) {
      store.days[D3] = { date: D3, eaten: { [slots[0]]: `${D3}T08:00:00Z` }, extras: [gummy("e1", 450, slots[0])],
        ...(itemOverrides ? { itemOverrides } : {}) };
      const r = resolveDay(store, D3);
      expect([k3(slots[0]), k3(slots[1]), r.slots.find((s) => s.slot === slots[0])!.macros.kcal, r.consumed.kcal])
        .toEqual([undefined, expect.closeTo((DAY.kcal - 450) / (slots.length - 1), 5), 0, 450]);
    }
    store.days[D3] = { date: D3, extras: [gummy("e1", 5000)] }; expect(k3(slots[0])).toBe(0);
    const last = slots.at(-1)!; store.days[D3] = { date: D3, itemOverrides: { [last]: clearMeal(undefined, null) } };
    expect([k3(last), k3(slots[0])]).toEqual([undefined, expect.closeTo(DAY.kcal / (slots.length - 1), 5)]);
    store.days[D3] = { date: D3, itemOverrides: { [slots[0]]: savedOverride([
      part("whey protein powder", 62, { kcal: 544, protein: 55, carbs: 33, fat: 21 })], "Whey protein shake") } };
    expect([k3(slots[0]), k3(slots[1]), p3(slots[0])?.kcal])
      .toEqual([undefined, expect.closeTo((DAY.kcal - 544) / (slots.length - 1), 5), expect.closeTo(DAY.kcal / slots.length, 5)]);
    store.days[D3] = { date: D3, eaten: { [slots[0]]: `${D3}T08:00:00Z` } }; expect(p3(slots[0])).toBeUndefined();
    store.settings = { ...store.settings, activeTargetProfile: undefined } as Store["settings"];
    expect(p3(slots[0])).toBeUndefined();
  });

  it("keeps the owner's 2026-10-04 Meal 1 target consistent and checks remainingPool edge cases", () => {
    const base = owner();
    expect(ratiosFor(base, D4)).toMatchObject({ dayType: "rest", targets: REST });
    expect(restSlots(base, D4)).toEqual(["meal-1", "meal-2", "meal-3", "meal-4"]);
    const tight = planningSlotTarget(base, D4, "rest", "meal-1");
    expectConsistent(tight);
    expect([tight!.kcal, tight!.protein, tight!.carbs, tight!.fat])
      .toEqual([expect.closeTo(111, 5), expect.closeTo(27.75, 5), 0, 0]);
    expect(scaledSlotTarget(base, D4, "rest", "meal-4")).toEqual(ZERO_MACROS);
    delete base.days[D4]!.itemOverrides!["meal-2"];
    const roomy = planningSlotTarget(base, D4, "rest", "meal-1");
    expectConsistent(roomy);
    expect([roomy!.kcal, roomy!.protein, roomy!.fat, roomy!.carbs]).toEqual([
      expect.closeTo(1162 / 3, 5), expect.closeTo(136.6 / 3, 5), expect.closeTo(31 / 3, 5),
      expect.closeTo((1162 - 4 * 136.6 - 9 * 31) / 4 / 3, 5)]);
    expect(remainingPool(REST, { kcal: 1669, protein: 121.9, carbs: 135.8, fat: 70.7 }))
      .toMatchObject({ kcal: expect.closeTo(222, 5), protein: expect.closeTo(55.5, 5), carbs: 0, fat: 0 });
    expect(remainingPool(REST, { kcal: 2500, protein: 10, carbs: 10, fat: 10 })).toEqual(ZERO_MACROS);
  });

  it("holds non-negativity, Atwater bounds and pool sum across 500 seeded random days", () => {
    const randM = (next: () => number, sc: number): Macros => {
      const protein = next() * 80 * sc, carbs = next() * 100 * sc, fat = next() * 40 * sc;
      return { kcal: next() < 0.1 ? next() * 600 * sc : (4 * protein + 4 * carbs + 9 * fat) * (0.75 + next() * 0.5),
        protein, carbs, fat };
    };
    let checked = 0;
    for (let seed = 1; seed <= 500; seed += 1) {
      const next = mulberry32(seed), store = owner();
      store.settings = { ...store.settings, mealsPerDay: 2 + Math.floor(next() * 5) } as Store["settings"];
      const slots = restSlots(store, D4);
      const itemOverrides: Partial<Record<SlotId, SlotOverride>> = {}, eaten: Partial<Record<SlotId, string>> = {};
      for (const s of slots) {
        const r = next();
        if (r < 0.35) itemOverrides[s] = savedOverride([part("food", 100, randM(next, 1 + next() * 2))], "Saved");
        else if (r < 0.45) itemOverrides[s] = { baseMealId: null, components: [], cleared: true };
        if (next() < 0.25) eaten[s] = `${D4}T12:00:00Z`;
      }
      const extras = Array.from({ length: Math.floor(next() * 4) }, (_, i) => makeLog(`e${i}`, D4, 0,
        next() < 0.5 ? slots[Math.floor(next() * slots.length)] : undefined,
        { macros: randM(next, 0.5 + next() * 2), at: `${D4}T15:00:00Z` }));
      store.days[D4] = { date: D4, itemOverrides, eaten, extras };
      const open = slots.flatMap((s) => { const t = scaledSlotTarget(store, D4, "rest", s); return t ? [t] : []; });
      for (const s of slots) { const p = planningSlotTarget(store, D4, "rest", s); if (p) expectConsistent(p); }
      if (!open.length) continue;
      open.forEach(expectConsistent);
      for (const share of open) expect(share).toEqual(open[0]);
      const sum = sumMacros(open), day = store.days[D4]!;
      const fixed = sumMacros(slots.filter((s) => !scaledSlotTarget(store, D4, "rest", s))
        .flatMap((s) => { const f = frozenEatenShare(store, D4, "rest", s);
          return f ? [f] : (day.itemOverrides?.[s]?.components ?? []).map((c) => c.macros); }));
      const logs = loggedOutsideSlots(day), used = sumMacros([fixed, logs]), pool = remainingPool(REST, used);
      expect([sum.kcal, sum.protein, sum.carbs, sum.fat]).toEqual([
        expect.closeTo(Math.max(0, REST.kcal - used.kcal), 6), expect.closeTo(pool.protein, 6),
        expect.closeTo(pool.carbs, 6), expect.closeTo(pool.fat, 6)]);
      expect(sum.protein).toBeLessThanOrEqual(Math.max(0, REST.protein - used.protein) + 1e-6);
      checked += 1;
    }
    expect(checked).toBeGreaterThan(300);
  });
});
