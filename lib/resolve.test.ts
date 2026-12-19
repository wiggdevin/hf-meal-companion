import { describe, expect, it } from "vitest";
import { comp, m, makeExtra, makeFood } from "@/tests/helpers/coloc/lib/_domain-helpers";
import { getMealOptions } from "./meals";
import {
  dayNutrientTotals, entryMacros, frozenEatenShare, planningSlotTarget, resolveDay,
  scaledSlotTarget, snapshotMacros,
} from "./resolve";
import { defaultSettings, defaultStore } from "./store";
import type { ConsumedRecipeSnapshot, FoodComponent, LoggedFood, ResolvedDay, SlotId, SlotOverride, Store, StoredDay } from "./types";

const D = "2026-09-07";
const AT = "2026-09-07T12:00:00Z";
const TARGETS = { revision: 3, training: m(2100, 130, 220, 78), rest: m(1800, 130, 150, 76),
  pins: { trainingKcal: null, restKcal: null, proteinG: null } };
const EVEN = { revision: 1, training: m(1800, 120, 180, 60), rest: m(1800, 120, 180, 60) };
const [SHARE, AFTER] = [m(600, 40, 60, 20), m(550, 37.5, 55, 17.5)];
const cooked = comp("My saved rice", 1, "cup", "carb", m(200, 5, 40, 2));
const burrito = comp("Chicken burrito bowl", 1, "whole", "free", m(700, 45, 70, 25));
const snap: ConsumedRecipeSnapshot = { baseMealId: "recipe:burrito", title: "Chicken burrito bowl", components: [burrito] };
const ov = (components: FoodComponent[], extra: Partial<SlotOverride> = {}): SlotOverride =>
  ({ baseMealId: null, components, ...extra });
const riceOv = ov([cooked], { title: "My rice" });
const slotOf = (day: ResolvedDay, id: SlotId) => day.slots.find((s) => s.slot === id);
const st = (s: Store, slot: SlotId) => scaledSlotTarget(s, D, "rest", slot);
const pt = (s: Store, slot: SlotId) => planningSlotTarget(s, D, "rest", slot);
const makeStore = (o: { targets?: boolean, foods?: boolean } = {}): Store => ({
  version: 1, firstOpenedAt: "2026-09-20T12:00:00Z", days: {},
  settings: { ...defaultSettings(), trainingWeekdays: [1], activeTargetProfile: o.targets ? TARGETS : null },
  foods: o.foods ? { p: makeFood("p", "protein"), c: makeFood("c", "carb"), f: makeFood("f", "fat") } : {},
});
const layout = (n: number, day: Partial<StoredDay> = {}, profile = EVEN): Store => {
  const s = defaultStore();
  s.settings.mealsPerDay = n;
  s.settings.activeTargetProfile = profile;
  s.days[D] = { date: D, ...day };
  return s;
};
const nut = (amount: number | null, unit: string) => ({
  amount, unit, basis: "per_100g" as const, source: "fdc_sr_legacy", source_version: "2026-04", revision_id: 910,
});
const snapEntry = makeExtra("e1", {
  foodId: "catalog:41", name: "Food", portionLabel: "140 g", qty: 140, grams: 140,
  macros: m(9999, 9999, 9999, 9999), at: "2026-09-11T18:00:00.000Z",
  items: [{ id: "i1", foodId: "catalog:41", seq: 1, food_ref_id: "uuid-1", grams: 140, qty: 140, unit: "g",
    name: "Food", portionLabel: "140 g", macros: m(9999, 9999, 9999, 9999),
    snapshot: { energy_kcal: nut(231, "kcal"), protein: nut(43.4, "g"),
      carbohydrate: nut(0, "g"), fat_total: nut(5, "g"), iron: nut(1.5, "mg") } }],
}) as LoggedFood;

describe("resolveDay authority, nutrients, and layout", () => {
  it.each<[string, { targets?: boolean, foods?: boolean }, boolean]>([
    ["fresh account has empty slots and no targets", {}, false],
    ["missing target revision does not rotate foods", { foods: true }, false],
    ["targets without account foods keep slots empty", { targets: true }, true],
  ])("%s", (_l, opts, hasT) => {
    const day = resolveDay(makeStore(opts), D);
    expect(day.targets).toEqual(hasT ? TARGETS.training : null);
    if (!opts.targets && !opts.foods) expect(day.slots).toHaveLength(3);
    expect(day.slots.every((s) => !s.meal && !s.components.length && !s.macros.kcal && !s.eaten)).toBe(true);
  });

  it.each<[string, () => void]>([
    ["materializes explicit override without foods/targets", () => {
      const s = makeStore();
      const rice = comp("Catalog rice", 150, "g", "carb", m(190, 4, 42, 0));
      s.days[D] = { date: D, itemOverrides: { "meal-1": ov([rice], { title: "Rice bowl" }) } };
      expect(slotOf(resolveDay(s, D), "meal-1"))
        .toMatchObject({ meal: { name: "Rice bowl" }, components: [rice], macros: rice.macros });
    }],
    ["adds logged extras without targets", () => {
      const s = makeStore();
      s.days[D] = { date: D, extras: [makeExtra("e1", { foodId: "banana", name: "Banana", grams: 118, macros: m(105, 1, 27, 0) })] };
      expect(resolveDay(s, D).consumed).toEqual(m(105, 1, 27, 0));
    }],
    ["prefers frozen item snapshots", () =>
      expect([snapshotMacros(snapEntry.items), entryMacros(snapEntry).kcal]).toEqual([m(231, 43.4, 0, 5), 231])],
    ["totals non-macro nutrients", () => {
      const s = makeStore();
      s.days[D] = { date: D, extras: [snapEntry] };
      expect(dayNutrientTotals(resolveDay(s, D)).get("iron")?.amount).toBe(1.5);
    }],
    ["counts every logged item for coverage (#22)", () => {
      const s = makeStore();
      s.days[D] = { date: D, extras: [snapEntry,
        { ...snapEntry, id: "e2", items: [{ ...snapEntry.items![0], id: "i2", snapshot: {} }] }] };
      const t = dayNutrientTotals(resolveDay(s, D));
      expect(t.get("energy_kcal")).toMatchObject({ amount: 231, itemsWithValue: 1, itemsTotal: 2, coverage: 0.5 });
      expect(t.get("iron")?.coverage).toBe(0.5);
    }],
    ["shows only meal slots and keeps authored content", () => {
      const day = resolveDay(layout(4, { itemOverrides: { "meal-2": riceOv } }), D);
      expect([day.slots.map((s) => s.slot), day.slots[1].meal?.name, day.slots.filter((s) => s.meal).length])
        .toEqual([["meal-1", "meal-2", "meal-3", "meal-4"], "My rice", 1]);
    }],
    ["splits remaining targets after a fixed user meal", () => {
      const s = layout(4, { itemOverrides: { "meal-2": riceOv } },
        { revision: 1, training: m(2400, 160, 260, 80), rest: m(2000, 160, 160, 80) });
      const day = resolveDay(s, D);
      expect([day.slots.length, scaledSlotTarget(s, D, day.dayType, "meal-1"), scaledSlotTarget(s, D, day.dayType, "meal-2")])
        .toEqual([4, m(600, 155 / 3, (1800 - 4 * 155 - 9 * 78) / 4 / 3, 26), undefined]);
    }],
    ["includes added third meal and excludes removed meal", () =>
      expect(resolveDay(layout(2, { itemOverrides: {
        "meal-3": ov([], { added: true, time: "21:00" }), "meal-1": ov([], { removed: true }),
      } }), D).slots.map((sl) => sl.slot)).toEqual(["meal-2", "meal-3"])],
    ["resizes generated meals around a cleared card", () => {
      const s = layout(3, { itemOverrides: { "meal-2": ov([]) } });
      expect([st(s, "meal-1")?.kcal, st(s, "meal-2"), pt(s, "meal-1")?.kcal, pt(s, "meal-2")])
        .toEqual([900, undefined, 900, SHARE]);
    }],
    ["reserves cleared slot planning share after authored meal", () => {
      const s = layout(4, { itemOverrides: { "meal-1": riceOv, "meal-4": ov([], { cleared: true }) } });
      expect([st(s, "meal-4"), pt(s, "meal-4")]).toEqual([undefined, m(1600 / 3, 115 / 3, 140 / 3, 58 / 3)]);
    }],
    ["assigns default times to added meals missing time", () => {
      const day = resolveDay(layout(3, { itemOverrides: {
        "meal-4": ov([], { added: true }), "meal-5": ov([], { added: true }),
      } }), D);
      expect([slotOf(day, "meal-4")?.time, slotOf(day, "meal-5")?.time]).toEqual(["21:00", "21:30"]);
    }],
    ["shows and totals only explicitly recorded historical rituals", () => {
      const s = defaultStore();
      const coffee = getMealOptions("rest", "coffee")[0];
      s.days[D] = { date: D, eaten: { coffee: "2026-09-07T14:00:00Z", "hot-chocolate": "2026-09-07T23:00:00Z" },
        itemOverrides: { "hot-chocolate": ov([cooked], { title: "My drink" }) } };
      const day = resolveDay(s, D);
      expect(day.slots.map((sl) => sl.slot)).toContain("coffee");
      expect([slotOf(day, "hot-chocolate")?.meal?.name, day.consumed.kcal])
        .toEqual(["My drink", coffee.macros.kcal + cooked.macros.kcal]);
      expect(resolveDay(s, "2026-09-08").slots.some((sl) => sl.slot === "coffee" || sl.slot === "hot-chocolate")).toBe(false);
    }],
    ["keeps saved historical ritual visible with 0 unlogged kcal", () => {
      const s = defaultStore();
      s.days[D] = { date: D, itemOverrides: { "post-refuel": ov([cooked], { title: "My smoothie" }) } };
      const day = resolveDay(s, D);
      expect([slotOf(day, "post-refuel")?.meal?.name, day.consumed.kcal]).toEqual(["My smoothie", 0]);
    }],
    ["keeps authored meal beyond a lower meal-count choice", () => {
      const day = resolveDay(layout(2, { itemOverrides: {
        "meal-4": ov([cooked], { title: "Saved fourth meal" }), "meal-5": ov([], { time: "20:00" }),
      } }), D);
      expect([day.slots.map((sl) => sl.slot), slotOf(day, "meal-4")?.meal?.name])
        .toEqual([["meal-1", "meal-2", "meal-4"], "Saved fourth meal"]);
    }],
  ])("%s", (_l, run) => run());

  describe("eaten recipe slot edits", () => {
    it("sizes other slots by edited meal, not stale snapshot", () => {
      const s = layout(3, { eaten: { "meal-2": AT }, consumedSlots: { "meal-2": snap },
        itemOverrides: { "meal-2": { baseMealId: "recipe:burrito", title: "Side salad", components: [cooked], followPlan: false } } });
      expect([st(s, "meal-1"), st(s, "meal-2"), pt(s, "meal-2")]).toEqual([m(800, 57.5, 70, 29), undefined, undefined]);
    });

    const rtComp = { ...burrito, macros: { ...burrito.macros, kcal: 700 + 1e-9 } };
    it.each<[string, SlotOverride]>([
      ["unrelated pre-existing override", ov([cooked], { title: "My rice", followPlan: false })],
      ["matching override", snap],
      ["cleared override", { baseMealId: "recipe:burrito", components: [], cleared: true }],
      ["stale followPlan override", ov([], { followPlan: true, time: "19:00" })],
      ["harmless float round-trip", { ...snap, components: [rtComp] }],
    ])("reserves eaten recipe snapshot with %s", (_l, o) =>
      expect(st(layout(3, { eaten: { "meal-2": AT }, consumedSlots: { "meal-2": snap }, itemOverrides: { "meal-2": o } }), "meal-1"))
        .toEqual(AFTER));

    it("ignores consumedSlots snapshot on uneaten slot", () => {
      const s = layout(3, { consumedSlots: { "meal-2": snap } });
      expect([st(s, "meal-2") !== undefined, st(s, "meal-1")]).toEqual([true, SHARE]);
    });

    it.each<[string, typeof snap | undefined, string | null]>([
      ["recipe snapshot cleared afterward", snap, "recipe:burrito"],
      ["no recipe snapshot at all", undefined, null],
    ])("offers no planning share for eaten slot with %s", (_l, consumed, baseMealId) =>
      expect(pt(layout(3, { eaten: { "meal-2": AT }, consumedSlots: consumed ? { "meal-2": consumed } : undefined,
        itemOverrides: { "meal-2": { baseMealId, components: [], cleared: true } } }), "meal-2")).toBeUndefined());

    it.each<[string, SlotOverride | undefined]>([
      ["no override", undefined],
      ["followPlan shell", ov([], { followPlan: true, time: "19:00" })],
    ])("keeps even share for eaten generated meal with %s", (_l, o) => {
      const s = layout(3, { eaten: { "meal-2": AT }, itemOverrides: o ? { "meal-2": o } : undefined });
      expect([frozenEatenShare(s, D, "rest", "meal-2"), st(s, "meal-2"), st(s, "meal-1")]).toEqual([SHARE, undefined, SHARE]);
    });
  });
});
