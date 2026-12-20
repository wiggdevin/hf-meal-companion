import { describe, expect, it } from "vitest";
import { getMealOptions } from "@/lib/meals";
import type { DayType, Meal, SlotId } from "@/lib/types";

const DAY_TYPES: DayType[] = ["training-10", "training-7-fasted", "rest"];
const RITUAL_SLOTS: SlotId[] = ["coffee", "pouches-pre", "post-refuel", "hot-chocolate"];
const BEFORE: Record<string, [number, number, number, number]> = {
  "coffee--black-coffee": [0, 0, 0, 0], "coffee--latte": [125, 3, 17, 5],
  "hot-chocolate--om-mushroom-hot-chocolate": [154, 3, 22, 6],
  "post-refuel--shake-banana-latte": [488, 30, 65, 12],
  "post-refuel--shake-banana-jasmine-rice-latte": [488, 30, 65, 12],
  "post-refuel--shake-banana-melon-latte": [488, 30, 65, 12],
  "post-refuel--shake-banana-sweet-potato-latte": [488, 30, 65, 12],
  "post-refuel--shake-banana-white-rice-latte": [488, 30, 65, 12],
  "pouches-pre--banana-cup-melon": [148, 1, 36, 0],
  "pouches-pre--butternut-squash-half-a-banana": [148, 1, 36, 0],
  "pouches-pre--jasmine-rice-cup": [148, 1, 36, 0],
  "pouches-pre--sweet-potato-cup": [148, 1, 36, 0],
  "pouches-pre--white-rice-cup": [148, 1, 36, 0],
};
function allRituals() {
  const found = new Map<string, Meal>();
  for (const dt of DAY_TYPES) for (const s of RITUAL_SLOTS) for (const m of getMealOptions(dt, s)) found.set(m.id, m);
  return found;
}
describe("ritual decomposition invariants", () => {
  it("keeps exact ritual set, recorded totals, component sums and split editable lines", () => {
    const rituals = allRituals();
    expect([...rituals.keys()].sort()).toEqual(Object.keys(BEFORE).sort());
    for (const [id, totals] of Object.entries(BEFORE)) {
      const m = rituals.get(id)!;
      expect([m.macros.kcal, m.macros.protein, m.macros.carbs, m.macros.fat], id).toEqual(totals);
      const s = m.components.reduce((t, c) =>
        ({ p: t.p + c.macros.protein, c: t.c + c.macros.carbs, f: t.f + c.macros.fat }), { p: 0, c: 0, f: 0 });
      expect([s.p, s.c, s.f], id).toEqual([expect.closeTo(m.macros.protein, 5),
        expect.closeTo(m.macros.carbs, 5), expect.closeTo(m.macros.fat, 5)]);
    }
    for (const id of ["coffee--latte", "hot-chocolate--om-mushroom-hot-chocolate"]) {
      const m = rituals.get(id)!;
      expect([m.components.length > 1, m.components.some((c) => /milk/i.test(c.name))]).toEqual([true, true]);
    }
    const carbs = rituals.get("pouches-pre--banana-cup-melon")!;
    expect([carbs.components.length, carbs.components.every((c) => c.qty > 0)]).toEqual([2, true]);
    const names = carbs.components.map((c) => c.name.toLowerCase());
    expect([new Set(names).size, names.filter((n) => n.includes("banana")).length,
      names.filter((n) => n.includes("melon")).length]).toEqual([2, 1, 1]);
  });
});
