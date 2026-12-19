/** Rotating meal library per (dayType, slot) plus legacy Floor Day template. */
import { macroKcal } from "./scaling";
import type { DayType, FoodComponent, Macros, Meal, MealTag, SlotId } from "./types";

type RoleCode = "p" | "c" | "f" | "x";
type ItemSpec = readonly [name: string, qty: number, unit: FoodComponent["unit"], role: RoleCode, a: number, b?: number, c?: number];
type MealSpec = readonly [name: string, items: readonly ItemSpec[], prepMinutes: number, tags?: readonly MealTag[]];

const ROLES: Record<RoleCode, FoodComponent["role"]> = { p: "protein", c: "carb", f: "fat", x: "free" };
const [LF, LO, NC, EO, FD] = ["low-fibre", "leftovers-friendly", "no-cook", "eat-out-ok", "floor-day"] as const;
const macros = (protein: number, carbs: number, fat: number): Macros => ({ protein, carbs, fat, kcal: macroKcal({ protein, carbs, fat }) });
const slugify = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");

function buildMeal(slot: SlotId, [name, items, prepMinutes, tags = []]: MealSpec): Meal {
  const components: FoodComponent[] = items.map(([n, qty, unit, r, a, b = 0, c = 0]) => ({
    name: n, qty, unit, role: ROLES[r],
    macros: r === "p" ? macros(a, 0, b) : r === "c" ? macros(0, a, 0) : r === "f" ? macros(0, 0, a) : macros(a, b, c),
  }));
  const t = components.reduce((acc, c) => ({ protein: acc.protein + c.macros.protein, carbs: acc.carbs + c.macros.carbs, fat: acc.fat + c.macros.fat }), { protein: 0, carbs: 0, fat: 0 });
  return { id: `${slot}--${slugify(name)}`, name, slot, components, macros: macros(t.protein, t.carbs, t.fat), prepMinutes, tags: [...tags] };
}

const buildSlots = (map: Partial<Record<SlotId, readonly MealSpec[]>>): Partial<Record<SlotId, Meal[]>> =>
  Object.fromEntries((Object.entries(map) as [SlotId, readonly MealSpec[]][]).map(([slot, list]) => [slot, list.map((s) => buildMeal(slot, s))]));

export const SLOT_LABELS: Record<SlotId, string> = {
  coffee: "Coffee", "pouches-pre": "Pre-training carbs", "post-refuel": "Post-training refuel",
  "meal-1": "Meal 1", "meal-2": "Meal 2", "meal-3": "Meal 3", "meal-4": "Meal 4", "meal-5": "Meal 5", "meal-6": "Meal 6",
  "hot-chocolate": "Hot chocolate",
};

const P = { chk: "Chicken breast", stk: "Sirloin steak", alb: "Canned albacore, drained", ahi: "Ahi tuna" } as const;
const C = {
  wr: ["White rice, cooked", "cup"], jr: ["Jasmine rice, cooked", "cup"], sp: ["Sweet potato, peeled & cooked", "cup"],
  wp: ["White potato, peeled & boiled", "cup"], bn: ["Butternut squash, roasted", "cup"], ba: ["Banana", "whole"], ml: ["Melon", "cup"],
} as const;
const F = { av: "Avocado", am: "Avocado mayo", ab: "Almond butter", oo: "Olive oil" } as const;
const p = (k: keyof typeof P, q: number, pr: number, f: number): ItemSpec => [P[k], q, "oz", "p", pr, f];
const c = (k: keyof typeof C, q: number, cb: number): ItemSpec => [C[k][0], q, C[k][1], "c", cb];
const f = (k: keyof typeof F, q: number, fa: number): ItemSpec => [F[k], q, "tbsp", "f", fa];

const LATTE: MealSpec = ["Latte", [["Espresso", 2, "oz", "x", 0, 0, 0], ["Oat milk", 1, "cup", "x", 3, 17, 5]], 3];
const SHAKE: ItemSpec = ["Protein shake", 1, "whole", "p", 29, 2];
const OAT_LATTE: ItemSpec = ["Oat milk latte", 1, "cup", "x", 1, 0, 10];
const BANANA_L: ItemSpec = ["Banana, large", 1, "whole", "c", 31];

const MEAL_LIBRARY: Record<DayType, Partial<Record<SlotId, Meal[]>>> = {
  "training-10": buildSlots({
    coffee: [LATTE],
    "pouches-pre": [
      ["Banana + ½ cup melon", [["Banana, large", 1, "whole", "x", 0.6, 30, 0], ["Melon (cantaloupe)", 0.5, "cup", "x", 0.4, 6, 0]], 1, [NC, LF]],
      ["White rice, ¾ cup", [["White rice, cooked", 0.75, "cup", "x", 1, 36, 0]], 2, [LF, LO]],
      ["Jasmine rice, ¾ cup", [["Jasmine rice, cooked", 0.75, "cup", "x", 1, 36, 0]], 2, [LF, LO]],
      ["Sweet potato, ¾ cup", [["Sweet potato, peeled & cooked", 0.75, "cup", "x", 1, 36, 0]], 2, [LO]],
      ["Butternut squash + half a banana", [["Butternut squash, roasted", 1, "cup", "x", 0.4, 21, 0], ["Banana, medium (half)", 0.5, "whole", "x", 0.6, 15, 0]], 2, [LO]],
    ],
    "meal-1": [
      ["Chicken, rice & avocado", [p("chk", 6, 45, 6), c("wr", 2, 75), f("av", 4, 21)], 20, [LF, LO]],
      ["Steak, sweet potato & avocado", [p("stk", 6.5, 45, 10), c("sp", 1.5, 75), f("av", 3, 17)], 20, [LF]],
      ["Albacore, potato & almond butter", [p("alb", 6.4, 45, 4), c("wp", 1.5, 75), f("ab", 2.5, 23)], 15, [LF, NC]],
      ["Ahi tuna, jasmine rice & olive oil", [p("ahi", 6, 45, 5), c("jr", 2, 75), f("oo", 1.6, 22)], 20, [LF, LO]],
      ["Steak, butternut squash & almond butter", [p("stk", 6.5, 45, 10), c("bn", 2.2, 75), f("ab", 1.9, 17)], 25, [LF]],
      ["Ahi tuna, melon & avocado", [p("ahi", 6, 45, 5), c("ml", 2.5, 75), f("av", 2.4, 22)], 5, [LF, NC, EO]],
    ],
    "meal-2": [
      ["Steak, banana & avocado mayo", [p("stk", 6.4, 45, 9), c("ba", 1.5, 38), f("am", 2.5, 23)], 20, [LF]],
      ["Ahi, melon & almond butter", [p("ahi", 6, 45, 5), c("ml", 1.5, 38), f("ab", 2.5, 27)], 15, [LF]],
      ["Albacore, rice & avocado", [p("alb", 6.4, 45, 4), c("wr", 0.85, 38), f("av", 3.1, 28)], 15, [LF, NC]],
      ["Chicken breast, sweet potato & olive oil", [p("chk", 6, 45, 6), c("sp", 0.76, 38), f("oo", 3.06, 26)], 20, [LF, LO]],
      ["Steak, jasmine rice & almond butter", [p("stk", 6.4, 45, 9), c("jr", 1.01, 38), f("ab", 2.56, 23)], 20, [LF]],
      ["Albacore, banana & avocado mayo", [p("alb", 6.4, 45, 4), c("ba", 1.52, 38), f("am", 3.08, 28)], 5, [LF, NC]],
    ],
    "meal-3": [
      ["Chicken, butternut & olive oil", [p("chk", 5.5, 41, 6), c("bn", 1, 34), f("oo", 1.8, 25)], 25, [LF, LO]],
      ["Steak, banana & avocado", [p("stk", 5.9, 41, 8), c("ba", 1.3, 34), f("av", 2.3, 23)], 20, [LF]],
      ["Ahi, melon & almond butter", [p("ahi", 5.5, 41, 4), c("ml", 1, 34), f("ab", 2.7, 27)], 15, [LF, EO]],
      ["Albacore, sweet potato & avocado mayo", [p("alb", 5.8, 41, 4), c("sp", 0.68, 34), f("am", 2.97, 27)], 10, [LF, NC]],
      ["Chicken breast, jasmine rice & avocado", [p("chk", 5.5, 41, 6), c("jr", 0.91, 34), f("av", 2.78, 25)], 20, [LF, LO]],
      ["Steak, potato & olive oil", [p("stk", 5.9, 41, 8), c("wp", 0.92, 34), f("oo", 2.7, 23)], 20, [LF, EO]],
    ],
  }),
  "training-7-fasted": buildSlots({
    coffee: [["Black coffee", [["Black coffee", 1, "cup", "x", 0, 0, 0]], 2]],
    "post-refuel": [
      ["Shake + banana + latte", [SHAKE, ["Banana, large ×2", 2, "whole", "c", 65], OAT_LATTE], 3, [NC]],
      ["Shake + banana & melon + latte", [SHAKE, BANANA_L, ["Melon (cantaloupe)", 2.5, "cup", "c", 34], OAT_LATTE], 3, [NC]],
      ["Shake + banana & white rice + latte", [SHAKE, BANANA_L, c("wr", 0.75, 34), OAT_LATTE], 4, [LO]],
      ["Shake + banana & jasmine rice + latte", [SHAKE, BANANA_L, c("jr", 0.75, 34), OAT_LATTE], 4, [LO]],
      ["Shake + banana & sweet potato + latte", [SHAKE, BANANA_L, c("sp", 0.8, 34), OAT_LATTE], 4, [LO]],
    ],
    "meal-1": [
      ["Chicken, rice & avocado", [p("chk", 5.3, 40, 5), c("wr", 1.22, 55), f("av", 2.3, 23)], 20, [LF, LO]],
      ["Steak, potato & mayo", [p("stk", 5.7, 40, 8), c("wp", 1.5, 55), f("am", 2.2, 20)], 20, [LF]],
      ["Albacore, banana & almond butter", [p("alb", 5.7, 40, 3), c("ba", 2, 55), f("ab", 2.8, 25)], 10, [LF, NC]],
      ["Ahi tuna, sweet potato & olive oil", [p("ahi", 5.3, 40, 4), c("sp", 1.1, 55), f("oo", 2.82, 24)], 20, [LF]],
      ["Chicken breast, jasmine rice & almond butter", [p("chk", 5.3, 40, 5), c("jr", 1.47, 55), f("ab", 2.56, 23)], 20, [LF, LO]],
      ["Albacore, melon & avocado mayo", [p("alb", 5.7, 40, 3), c("ml", 1.83, 55), f("am", 2.75, 25)], 10, [LF, NC]],
    ],
    "meal-2": [
      ["Chicken, rice & olive oil", [p("chk", 4.7, 35, 5), c("wr", 1, 45), f("oo", 2.6, 23)], 20, [LF, LO]],
      ["Ahi, sweet potato & avocado", [p("ahi", 4.7, 35, 3), c("sp", 0.9, 45), f("av", 2.5, 25)], 20, [LF]],
      ["Steak, banana & mayo", [p("stk", 5, 35, 7), c("ba", 1.7, 45), f("am", 2.1, 21)], 20, [LF]],
      ["Albacore, jasmine rice & almond butter", [p("alb", 4.9, 35, 3), c("jr", 1.2, 45), f("ab", 2.78, 25)], 10, [LF, NC]],
      ["Chicken caesar wrap (GF, no parm), melon & avocado", [p("chk", 4.7, 35, 5), c("ml", 1.5, 45), f("av", 2.56, 23)], 15, [LF, EO]],
      ["Steak, sweet potato & olive oil", [p("stk", 5, 35, 7), c("sp", 0.9, 45), f("oo", 2.47, 21)], 20, [LF, EO]],
    ],
    "meal-3": [
      ["Chicken, butternut & olive oil", [p("chk", 4, 30, 4), c("bn", 1.03, 35), f("oo", 2.6, 23)], 25, [LF, LO]],
      ["Steak, melon & avocado", [p("stk", 4.3, 30, 6), c("ml", 1, 35), f("av", 2.4, 21)], 20, [LF]],
      ["Albacore, rice & almond butter", [p("alb", 4.3, 30, 3), c("wr", 0.78, 35), f("ab", 2.4, 24)], 10, [LF, NC]],
      ["Ahi tuna, banana & avocado mayo", [p("ahi", 4, 30, 3), c("ba", 1.4, 35), f("am", 2.64, 24)], 5, [LF, NC, EO]],
      ["Eggs & prosciutto, sweet potato & avocado", [["Eggs ×4", 4, "whole", "p", 26, 20], ["Prosciutto", 1, "oz", "p", 4, 3], c("sp", 0.7, 35), f("av", 0.44, 4)], 10, [LF]],
      ["Chicken breast, potato & olive oil", [p("chk", 4, 30, 4), c("wp", 0.95, 35), f("oo", 2.71, 23)], 20, [LF, LO]],
    ],
  }),
  rest: buildSlots({
    coffee: [LATTE],
    "meal-1": [
      ["Chicken & avocado", [p("chk", 5.9, 44, 6), ["Banana (half)", 0.5, "whole", "c", 12], f("av", 2.3, 21)], 20, [LF, LO]],
      ["Steak & avocado", [p("stk", 6.3, 44, 9), c("ml", 0.4, 12), f("av", 2, 18)], 20, [LF]],
      ["Ahi & almond butter", [p("ahi", 5.9, 44, 4), ["Banana (half)", 0.5, "whole", "c", 12], f("ab", 2.3, 23)], 15, [LF, EO]],
      ["Albacore, melon & avocado mayo", [p("alb", 6.2, 44, 4), c("ml", 0.4, 12), f("am", 2.53, 23)], 10, [LF, NC]],
      ["Steak, banana & avocado mayo", [p("stk", 6.3, 44, 9), c("ba", 0.48, 12), f("am", 2, 18)], 20, [LF]],
      ["Chicken breast, melon & almond butter", [p("chk", 5.9, 44, 6), c("ml", 0.4, 12), f("ab", 2.33, 21)], 20, [LF, LO]],
    ],
    "meal-2": [
      ["Chicken, sweet potato & olive oil", [p("chk", 5.7, 43, 5), c("sp", 0.44, 22), f("oo", 2.4, 22)], 20, [LF, LO]],
      ["Steak, banana & avocado", [p("stk", 6.1, 43, 8), c("ba", 0.8, 22), f("av", 2.1, 19)], 20, [LF]],
      ["Albacore, melon & almond butter", [p("alb", 6.1, 43, 3), c("ml", 0.58, 22), f("ab", 2.4, 24)], 10, [LF, NC]],
      ["Ahi tuna, sweet potato & avocado mayo", [p("ahi", 5.7, 43, 4), c("sp", 0.44, 22), f("am", 2.53, 23)], 15, [LF, NC]],
      ["Chicken breast, banana & almond butter", [p("chk", 5.7, 43, 5), c("ba", 0.88, 22), f("ab", 2.44, 22)], 20, [LF, LO]],
      ["Steak, melon & avocado mayo", [p("stk", 6.1, 43, 8), c("ml", 0.73, 22), f("am", 2.09, 19)], 15, [LF, EO]],
    ],
    "meal-3": [
      ["Chicken, rice & avocado", [p("chk", 5.6, 42, 4), c("wr", 0.82, 37), f("av", 1.8, 16)], 20, [LF, LO]],
      ["Steak, potato & mayo", [p("stk", 6, 42, 6), c("wp", 1, 37), f("am", 1.6, 14)], 20, [LF]],
      ["Ahi, banana & almond butter", [p("ahi", 5.6, 42, 3), c("ba", 1.5, 37), f("ab", 1.9, 17)], 15, [LF, EO]],
      ["Albacore, sweet potato & olive oil", [p("alb", 5.9, 42, 3), c("sp", 0.74, 37), f("oo", 2, 17)], 10, [LF, NC]],
      ["Chicken breast, banana & avocado", [p("chk", 5.6, 42, 4), c("ba", 1.48, 37), f("av", 1.78, 16)], 20, [LF, LO]],
      ["Steak, melon & avocado mayo", [p("stk", 6, 42, 6), c("ml", 1.06, 37), f("am", 1.54, 14)], 15, [LF, EO]],
    ],
    "hot-chocolate": [["Om mushroom hot chocolate", [["Om mushroom hot chocolate", 1, "cup", "x", 0, 5, 1], ["Oat milk", 1, "cup", "x", 3, 17, 5]], 3]],
  }),
};

// Kept exported for tests/today/floor-day-avoid.test.ts until Wave 4 fixture move.
export const FLOOR_DAY_MEALS: Meal[] = [
  buildMeal("meal-1", ["4 eggs + banana", [["Eggs ×4", 4, "whole", "p", 26, 20], c("ba", 1, 29)], 5, [FD, NC]]),
  buildMeal("meal-2", ["Albacore + sweet potato + avocado mayo", [["Canned albacore, drained", 5, "oz", "p", 35, 2], ["Sweet potato, microwaved", 1, "cup", "c", 40], f("am", 2, 18)], 5, [FD, NC]]),
  buildMeal("meal-3", ["Pre-cooked chicken + rice + olive oil", [["Chicken breast, pre-cooked", 6, "oz", "p", 45, 6], ["White rice, microwave pouch", 1, "cup", "c", 36], f("oo", 1, 8)], 5, [FD, NC, LO]]),
];

export const getMealOptions = (dayType: DayType, slot: SlotId): Meal[] => MEAL_LIBRARY[dayType]?.[slot] ?? [];
export const MEAL_SLOTS: SlotId[] = ["meal-1", "meal-2", "meal-3", "meal-4", "meal-5", "meal-6"];
export const isMealSlot = (slot: SlotId): boolean => MEAL_SLOTS.includes(slot);
export const SLOT_TARGETS: Record<DayType, Partial<Record<SlotId, Macros>>> = Object.fromEntries(
  (Object.keys(MEAL_LIBRARY) as DayType[]).map((dt) => [
    dt, Object.fromEntries((Object.keys(MEAL_LIBRARY[dt]) as SlotId[]).map((slot) => [slot, { ...MEAL_LIBRARY[dt][slot]![0].macros }])),
  ]),
) as Record<DayType, Partial<Record<SlotId, Macros>>>;
