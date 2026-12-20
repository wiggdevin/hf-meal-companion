import type { FoodHit } from "@/lib/coach/executors";

export type MealMacros = { kcal: number; protein: number; carbs: number; fat: number };
export type Role = "protein" | "carb" | "fat";
export const MIN_GRAMS = 15, MAX_GRAMS = 400, PORTION_CAP_MULTIPLE = 2, DEFAULT_PORTION_G = 150, MIN_SERVING_G = 50;
export const MAIN_FLOOR = 0.5, FIT_TOLERANCE = 0.1, FIT_FLOOR_G = 3, FIT_FLOOR_KCAL = 30, SOURCE_SHARE = 0.25;
export const NOTHING_LEFT = "nothing-left" as const;
const FIT_ORDER = ["protein", "kcal", "carbs", "fat"] as const;

export function macrosFor(hit: Pick<FoodHit, "kcalPer100g" | "proteinPer100g" | "carbsPer100g" | "fatPer100g">, grams: number): MealMacros {
  const per = (v: number | null | undefined) => ((v ?? 0) * grams) / 100;
  const kcal = hit.kcalPer100g != null ? per(hit.kcalPer100g) : per(hit.proteinPer100g) * 4 + per(hit.carbsPer100g) * 4 + per(hit.fatPer100g) * 9;
  const r = (v: number | null | undefined) => Math.round(per(v) * 10) / 10;
  return { kcal: Math.round(kcal), protein: r(hit.proteinPer100g), carbs: r(hit.carbsPer100g), fat: r(hit.fatPer100g) };
}
export function roleOf(hit: Pick<FoodHit, "proteinPer100g" | "carbsPer100g" | "fatPer100g">): Role {
  const p = (hit.proteinPer100g ?? 0) * 4, c = (hit.carbsPer100g ?? 0) * 4, f = (hit.fatPer100g ?? 0) * 9;
  return p >= c && p >= f ? "protein" : f > c ? "fat" : "carb";
}
export const clamp = (grams: number) => Math.max(MIN_GRAMS, Math.min(MAX_GRAMS, Math.round(grams / 5) * 5));
export const capped = (hit: FoodHit, grams: number) =>
  Math.min(clamp(grams), clamp(PORTION_CAP_MULTIPLE * (hit.portionGrams && hit.portionGrams > 0 ? hit.portionGrams : DEFAULT_PORTION_G)));
export function cappedComplement(hit: FoodHit, grams: number): number {
  const floor = (hit.fatPer100g ?? 0) >= 50 ? 5 : MIN_GRAMS;
  return Math.min(Math.max(floor, Math.min(MAX_GRAMS, Math.round(grams / 5) * 5)), clamp(PORTION_CAP_MULTIPLE * Math.max(hit.portionGrams ?? 0, MIN_SERVING_G)));
}
/** Two-pass sizing: carb/fat foods first, then protein carries what remains (with main floor >= 50%). */
export function sizeItems(chosen: { hit: FoodHit }[], target: MealMacros): number[] {
  const roles = chosen.map(({ hit }) => roleOf(hit)), share = (r: Role) => Math.max(1, roles.filter((x) => x === r).length);
  const grams = chosen.map(({ hit }, i) => {
    const role = roles[i];
    if (role === "protein") return 0;
    const density = (role === "carb" ? hit.carbsPer100g : hit.fatPer100g) ?? 0;
    return capped(hit, density <= 0 ? 100 : ((role === "carb" ? target.carbs : target.fat) / share(role) / density) * 100);
  });
  const left = Math.max(0, target.protein - chosen.reduce((s, { hit }, i) => s + ((hit.proteinPer100g ?? 0) * grams[i]) / 100, 0));
  const main = left > 0 ? roles.indexOf("protein") : -1;
  return chosen.map(({ hit }, i) => {
    if (roles[i] !== "protein") return grams[i];
    const density = hit.proteinPer100g ?? 0;
    return density <= 0 ? capped(hit, 100) : capped(hit, (Math.max(left / share("protein"), i === main ? MAIN_FLOOR * (target.protein / share("protein")) : 0) / density) * 100);
  });
}
// Protein shortfalls never soften below the 10% bar.
const macroFits = (totals: MealMacros, target: MealMacros, m: keyof MealMacros) =>
  target[m] <= 0 || Math.abs(totals[m] - target[m]) <= Math.max(target[m] * FIT_TOLERANCE, m === "protein" && totals.protein < target.protein ? 0 : m === "kcal" ? FIT_FLOOR_KCAL : FIT_FLOOR_G);
export const fitsTarget = (totals: MealMacros, target: MealMacros) => FIT_ORDER.every((m) => macroFits(totals, target, m));
export function fitNote(totals: MealMacros, target: MealMacros): string | null {
  const misses = FIT_ORDER.flatMap((m) => {
    if (macroFits(totals, target, m)) return [];
    const by = Math.round(Math.abs(totals[m] - target[m]));
    return by < 1 ? [] : [`${totals[m] > target[m] ? "over" : "under"} on ${m} by ${by} ${m === "kcal" ? "kcal" : "g"}`];
  });
  if (misses.length === 0) return null;
  const line = misses.join(", ");
  return `${line[0].toUpperCase()}${line.slice(1)} for this slot`;
}
export function macroSources(hit: Pick<FoodHit, "proteinPer100g" | "carbsPer100g" | "fatPer100g">): Set<Role> {
  const energy: [Role, number][] = [["protein", (hit.proteinPer100g ?? 0) * 4], ["carb", (hit.carbsPer100g ?? 0) * 4], ["fat", (hit.fatPer100g ?? 0) * 9]];
  const total = energy.reduce((s, [, v]) => s + v, 0);
  return total <= 0 ? new Set() : new Set(energy.filter(([, v]) => v / total >= SOURCE_SHARE).map(([r]) => r));
}
export function coveredMacros(totals: MealMacros, target: MealMacros): Set<Role> {
  const has = (a: number, w: number) => w <= 0 || a >= w * (1 - FIT_TOLERANCE), c = new Set<Role>();
  if (has(totals.protein, target.protein)) c.add("protein");
  if (has(totals.carbs, target.carbs)) c.add("carb");
  if (has(totals.fat, target.fat)) c.add("fat");
  return c;
}
export const missingMacro = (totals: MealMacros, target: MealMacros): "fat" | "carbs" | null => {
  const short = (a: number, t: number) => (t <= 0 ? 0 : Math.max(0, (t - a) / t));
  return short(totals.fat, target.fat) > FIT_TOLERANCE ? "fat" : short(totals.carbs, target.carbs) > FIT_TOLERANCE ? "carbs" : null;
};
export const clampMealTarget = (t: MealMacros, r: MealMacros): MealMacros =>
  ({ kcal: Math.min(t.kcal, r.kcal), protein: Math.min(t.protein, r.protein), carbs: Math.min(t.carbs, r.carbs), fat: Math.min(t.fat, r.fat) });
export function snackTarget(stillToEat: MealMacros, cap: number | null, _slotTarget?: MealMacros): MealMacros | typeof NOTHING_LEFT {
  if (stillToEat.kcal <= 0) return NOTHING_LEFT;
  const kcal = Math.min(stillToEat.kcal, cap ?? stillToEat.kcal), ratio = kcal / stillToEat.kcal;
  return { kcal, protein: stillToEat.protein * ratio, carbs: stillToEat.carbs * ratio, fat: stillToEat.fat * ratio };
}
