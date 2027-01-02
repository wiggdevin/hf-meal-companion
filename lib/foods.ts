import { macroKcal, roundToServing, SERVING_STEP } from "./scaling";
import type { DayType, FoodComponent, Macros, Meal, SlotId } from "./types";
export type FoodRole = "protein" | "carb" | "fat";
export type FoodStatus = "eats" | "avoid" | "neutral";
export type FoodUnit = FoodComponent["unit"];
export type MacroKey = "protein" | "carbs" | "fat";
export const MACRO_NUTRIENT_CODES = { protein: "protein", carbs: "carbohydrate", fat: "fat_total" } as const;
export type Food = {
  id: string; name: string; role: FoodRole; unit: FoodUnit; perUnit: { protein: number; carbs: number; fat: number };
  kcalPerUnit?: number; nutritionUnknown?: boolean; unmeasured?: readonly MacroKey[];
  /** It has a label, a brand or ingredients of its own, so it stands for one product (`lib/foods/same-food.ts`). */
  ownLabel?: true;
  status: FoodStatus; note?: string; noCook?: boolean; updatedAt: string; catalogFoodId?: number;
};
export type Picks = { protein: Food | null; carb: Food | null; fat: Food | null };
export const ROLE_LABELS: Record<FoodRole, string> = { protein: "Protein", carb: "Carbs", fat: "Fats" };
export const UNIT_LABELS: Record<FoodUnit, string> = {
  oz: "oz", cup: "cup", tbsp: "tbsp", tsp: "tsp", whole: "each", pouch: "pouch", can: "can", g: "g", ml: "ml",
};
const AVOID_WORDS = /\b(hate|hated|hurt|sick|tired|bloat|bloated|flare|pain|nausea|cramps|gassy|awful|never again)\b/i;
const COMPOSE_PREFIX = "compose:", KCAL_TOLERANCE = 0.1, MAX_POOL = 120;
export const foodKcalPerUnit = (food: Pick<Food, "perUnit" | "kcalPerUnit">): number =>
  typeof food.kcalPerUnit === "number" && Number.isFinite(food.kcalPerUnit) && food.kcalPerUnit >= 0 ? food.kcalPerUnit : macroKcal(food.perUnit);
export function withPerUnit(food: Food, perUnit: Food["perUnit"]): Food {
  if (food.perUnit.protein === perUnit.protein && food.perUnit.carbs === perUnit.carbs && food.perUnit.fat === perUnit.fat) return { ...food, perUnit };
  const { kcalPerUnit: _k, unmeasured: _u, ...rest } = food; void _k; void _u;
  return { ...rest, perUnit };
}
export function omitUnmeasured<T extends Partial<Record<string, number>>>(food: Pick<Food, "unmeasured">, values: T): T {
  if (!food.unmeasured?.length) return values;
  const drop = new Set<string>(food.unmeasured.map((key) => MACRO_NUTRIENT_CODES[key]));
  return Object.fromEntries(Object.entries(values).filter(([code]) => !drop.has(code))) as T;
}
export function accountPerUnit(food: Food): Partial<Record<string, number>> | undefined {
  const { protein, carbs, fat } = food.perUnit;
  if (food.nutritionUnknown || ![protein, carbs, fat].every((n) => Number.isFinite(n) && n >= 0)) return undefined;
  const r4 = (n: number) => Math.round(n * 10_000) / 10_000;
  return omitUnmeasured(food, { energy_kcal: r4(foodKcalPerUnit(food)), protein: r4(protein), carbohydrate: r4(carbs), fat_total: r4(fat) });
}
export const bannedReason = (name: string): string | null => (name.trim() ? null : "Enter a food name.");
export const noteSuggestsAvoid = (note: string): boolean => AVOID_WORDS.test(note);
export const foodToAvoid = (food: Food): Food => ({ ...food, status: "avoid" });
export const applyAvoidOffer = foodToAvoid;
export const slugify = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
export function eatsByRole(foods: Record<string, Food>): Record<FoodRole, Food[]> {
  const out: Record<FoodRole, Food[]> = { protein: [], carb: [], fat: [] };
  for (const f of Object.values(foods)) if (f.status === "eats") out[f.role].push(f);
  for (const role of Object.keys(out) as FoodRole[]) out[role].sort((a, b) => a.name.localeCompare(b.name));
  return out;
}
export const composeId = (picks: Picks): string => `${COMPOSE_PREFIX}${picks.protein?.id ?? "-"}+${picks.carb?.id ?? "-"}+${picks.fat?.id ?? "-"}`;
export const isComposeId = (id: string): boolean => id.startsWith(COMPOSE_PREFIX);
export function picksFromId(id: string, foods: Record<string, Food>): Picks | null {
  if (!isComposeId(id)) return null;
  const parts = id.slice(COMPOSE_PREFIX.length).split("+");
  if (parts.length !== 3) return null;
  const resolve = (fid: string, role: FoodRole): Food | null | undefined => {
    if (fid === "-") return null;
    const f = foods[fid];
    return f && f.status === "eats" && f.role === role ? f : undefined;
  };
  const [protein, carb, fat] = [resolve(parts[0], "protein"), resolve(parts[1], "carb"), resolve(parts[2], "fat")];
  return protein === undefined || carb === undefined || fat === undefined ? null : { protein, carb, fat };
}
export function componentFor(f: Food, qty: number): FoodComponent {
  if (!f.role) throw new Error("A meal component needs a food role");
  const protein = Math.round(f.perUnit.protein * qty), carbs = Math.round(f.perUnit.carbs * qty), fat = Math.round(f.perUnit.fat * qty);
  return { name: f.name, qty, unit: f.unit, role: f.role, macros: { protein, carbs, fat, kcal: macroKcal({ protein, carbs, fat }) } };
}
/** Step added fat down until total plate energy stays within KCAL_TOLERANCE. */
function fatServing(qty: number, unit: FoodUnit, fits: (qty: number) => boolean): number {
  if (!(qty > 0)) return 0;
  const step = SERVING_STEP[unit];
  for (let served = roundToServing(qty, unit); served > 1e-9; served = roundToServing(served - step, unit)) {
    if (fits(served)) return served;
    if (served - step < 1e-9) break;
  }
  return 0;
}
export function composeMeal(slot: SlotId, target: Macros, picks: Picks): Meal {
  let have = { protein: 0, carbs: 0, fat: 0 };
  const sized: Partial<Record<FoodRole, FoodComponent>> = {};
  const add = (c: FoodComponent) => {
    sized[c.role as FoodRole] = c;
    have = { protein: have.protein + c.macros.protein, carbs: have.carbs + c.macros.carbs, fat: have.fat + c.macros.fat };
  };
  if (picks.carb && picks.carb.perUnit.carbs > 0) {
    const qty = roundToServing(target.carbs / picks.carb.perUnit.carbs, picks.carb.unit);
    if (qty > 0) add(componentFor(picks.carb, qty));
  }
  if (picks.protein && picks.protein.perUnit.protein > 0) {
    const qty = roundToServing(target.protein / picks.protein.perUnit.protein, picks.protein.unit);
    if (qty > 0) add(componentFor(picks.protein, qty));
  }
  if (picks.fat && picks.fat.perUnit.fat > 0) {
    const fat = picks.fat;
    const qty = fatServing(Math.max(0, target.fat - have.fat) / fat.perUnit.fat, fat.unit, (q) => {
      const extra = componentFor(fat, q).macros;
      return macroKcal({ protein: have.protein + extra.protein, carbs: have.carbs + extra.carbs, fat: have.fat + extra.fat }) <= target.kcal * (1 + KCAL_TOLERANCE);
    });
    if (qty > 0) add(componentFor(fat, qty));
  }
  const components = [sized.protein, sized.carb, sized.fat].filter(Boolean) as FoodComponent[];
  const names = components.map((c) => c.name.split(",")[0].trim());
  const name = names.length === 0 ? "Nothing picked yet" : names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} & ${names[names.length - 1]}`;
  const allNoCook = [picks.protein, picks.carb, picks.fat].every((f) => !f || f.noCook);
  return {
    id: composeId(picks), name, slot, components, macros: { ...have, kcal: macroKcal(have) },
    prepMinutes: allNoCook ? 5 : 20, tags: allNoCook ? ["low-fibre", "no-cook"] : ["low-fibre"],
  };
}
const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
const lcm = (a: number, b: number): number => (a * b) / gcd(a, b);
export function rotationPool(dayType: DayType, slot: SlotId, target: Macros, foods: Record<string, Food>): Meal[] {
  void dayType;
  const { protein: P, carb: C, fat: F } = eatsByRole(foods);
  if (!P.length || !C.length || !F.length) return [];
  return Array.from({ length: Math.min(lcm(lcm(P.length, C.length), F.length), MAX_POOL) }, (_, i) => composeMeal(slot, target, {
    protein: P[i % P.length], carb: C[i % C.length], fat: F[i % F.length],
  }));
}
