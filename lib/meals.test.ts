import { describe, expect, it } from "vitest";
import { getMealOptions } from "./meals";
import { FLOOR_DAY_MEALS as F } from "@/tests/today/floor-day-fixture";
import { SLOT_ORDER } from "./plan-legacy";
import type { DayType, FoodComponent, Meal, SlotId } from "./types";

const DAY_TYPES: DayType[] = ["training-10", "training-7-fasted", "rest"];
const FIXED_SLOTS: SlotId[] = ["coffee", "hot-chocolate"];
const VALID_ROLES: FoodComponent["role"][] = ["protein", "carb", "fat", "free"];
const DAIRY = ("cheese yogurt yoghurt parmesan mozzarella ricotta dairy cream buttermilk ghee "
  + "whey casein kefir quark feta brie gouda gruyere cheddar provolone").split(" ");
const GLUTEN = "wheat gluten barley rye bread pasta cracker flour seitan couscous malt orzo farro".split(" ");
const SLOTS = DAY_TYPES.flatMap((d) => SLOT_ORDER[d].map((s) => ({ d, s, opts: getMealOptions(d, s) })));
const MEALS: Meal[] = [...SLOTS.flatMap((x) => x.opts), ...F];
const collect = (v: unknown, path = ""): { path: string; value: string }[] =>
  typeof v === "string" ? [{ path, value: v }] : Array.isArray(v) ? v.flatMap((x, i) => collect(x, `${path}[${i}]`))
    : v && typeof v === "object" ? Object.entries(v).flatMap(([k, x]) => collect(x, path ? `${path}.${k}` : k)) : [];
const hasDairy = (n: string, l = n.toLowerCase()) => DAIRY.some((w) => l.includes(w))
  || (/\bmilk\b/.test(l) && !/(oat|almond) milk/.test(l)) || (/\bbutter\b/.test(l) && !/almond butter/.test(l));
const hasGluten = (n: string) => GLUTEN.some((w) => n.toLowerCase().includes(w));
const near = (v: number, t: number) => Math.abs(v - t) <= Math.max(Math.abs(t) * 0.08, 2);
const pcf = (m: { macros: { protein: number; carbs: number; fat: number } }) =>
  ({ protein: m.macros.protein, carbs: m.macros.carbs, fat: m.macros.fat });
const sum = (list: { macros: { protein: number; carbs: number; fat: number } }[]) => list.reduce(
  (a, x) => ({ protein: a.protein + x.macros.protein, carbs: a.carbs + x.macros.carbs, fat: a.fat + x.macros.fat }),
  { protein: 0, carbs: 0, fat: 0 });
const total = (d: DayType, slots: SlotId[]) => sum(slots.map((s) => getMealOptions(d, s)[0]));

describe("meal library", () => {
  it.each([
    ["contains no apple in any field", () => MEALS.forEach((m) =>
      collect(m).forEach(({ path, value }) => expect(value.toLowerCase(), `${m.id}.${path}`).not.toContain("apple")))],
    ["sums component macros into meal macros", () => MEALS.forEach((m) => expect(pcf(m)).toEqual(sum(m.components)))],
    ["populates every slot in SLOT_ORDER", () => SLOTS.forEach(({ d, s, opts }) => expect(opts.length, `${d}/${s}`).toBeGreaterThan(0))],
    ["gives rotating slots >= 5 options", () => SLOTS.forEach(({ d, s, opts }) => {
      if (!FIXED_SLOTS.includes(s)) expect(opts.length, `${d}/${s}`).toBeGreaterThanOrEqual(5);
    })],
    ["gives every component a valid role", () =>
      MEALS.forEach((m) => m.components.forEach((c) => expect(VALID_ROLES, `${m.id}:${c.name}`).toContain(c.role)))],
    ["contains no gluten or dairy terms", () => MEALS.forEach((m) => m.components.forEach((c) =>
      expect([hasDairy(c.name), hasGluten(c.name)], `${m.id}:${c.name}`).toEqual([false, false])))],
    ["detects restricted dairy and gluten terms", () => {
      ["Buttermilk", "Buttermilk pancakes", "Ghee", "Whey protein", "Casein"].forEach((w) => expect(hasDairy(w), w).toBe(true));
      ["Malt", "Malted hot chocolate", "Couscous", "Couscous salad"].forEach((w) => expect(hasGluten(w), w).toBe(true));
    }],
    ["gives every option in a slot equal target macros", () =>
      SLOTS.forEach(({ opts: [first, ...rest] }) => rest.forEach((o) => expect(pcf(o)).toEqual(pcf(first))))],
    ["keeps every option within ~8% (or 2 g) of target", () => SLOTS.forEach(({ opts }) => opts.forEach((o) => expect([
      near(o.macros.protein, opts[0].macros.protein), near(o.macros.carbs, opts[0].macros.carbs), near(o.macros.fat, opts[0].macros.fat),
    ], o.id).toEqual([true, true, true])))],
    ["matches targets.md §5 day totals", () => expect([
      total("training-10", ["coffee", "pouches-pre", "meal-1", "meal-2", "meal-3"]),
      total("training-7-fasted", ["coffee", "post-refuel", "meal-1", "meal-2", "meal-3"]),
      total("rest", ["coffee", "meal-1", "meal-2", "meal-3", "hot-chocolate"]),
    ]).toEqual([{ protein: 135, carbs: 200, fat: 95 }, { protein: 135, carbs: 200, fat: 95 }, { protein: 135, carbs: 110, fat: 85 }])],
    ["has three Floor Day meals tagged floor-day", () => expect([F.length, new Set(F.map((m) => m.slot)),
      F.every((m) => m.tags.includes("floor-day"))]).toEqual([3, new Set(["meal-1", "meal-2", "meal-3"]), true])],
    ["totals Floor Day at 1,330 kcal / 106 g protein", () => expect([F.reduce((s, m) => s + m.macros.kcal, 0),
      F.reduce((s, m) => s + m.macros.protein, 0)]).toEqual([1330, 106])],
  ])("%s", (_l, check) => check());
});
