/** Macro redistribution (protein never scales with calories) and serving-step portion scaling. */
import { FLOORS, type FoodComponent, type Macros } from "./types";
export type DayCategory = "training" | "rest";
export type CalorieAdjustment = { macros: Macros; clamped: boolean; message?: string };
const MAX_CARB_INCREASE_G = 75;
const CLAMP_MESSAGE = "That is as low as this plan goes safely.";
export const SERVING_STEP: Record<FoodComponent["unit"], number> = {
  oz: 0.5, cup: 0.25, tbsp: 0.5, tsp: 0.5, whole: 1, pouch: 1, can: 1, g: 1, ml: 1,
};
export const macroKcal = (m: Pick<Macros, "protein" | "carbs" | "fat">): number =>
  m.protein * 4 + m.carbs * 4 + m.fat * 9;
export function adjustCalories(baseline: Macros, targetKcal: number, category: DayCategory): CalorieAdjustment {
  const protein = baseline.protein;
  const delta = targetKcal - baseline.kcal;
  if (delta === 0) return { macros: { ...baseline }, clamped: false };
  const finish = (carbsRaw: number, fatRaw: number, clamped: boolean): CalorieAdjustment => {
    const carbs = Math.round(carbsRaw);
    const fat = Math.round(fatRaw);
    return { macros: { protein, carbs, fat, kcal: macroKcal({ protein, carbs, fat }) }, clamped, ...(clamped ? { message: CLAMP_MESSAGE } : {}) };
  };
  if (delta > 0) {
    const carbAdd = Math.min(delta, MAX_CARB_INCREASE_G * 4);
    return finish(baseline.carbs + carbAdd / 4, baseline.fat + (delta - carbAdd) / 9, false);
  }
  const carbFloor = category === "training" ? FLOORS.carbsTraining : FLOORS.carbsRest;
  let rem = -delta;
  const carbDrop = Math.min(rem, Math.max(0, (baseline.carbs - carbFloor) * 4));
  rem -= carbDrop;
  const fatDrop = Math.min(rem, Math.max(0, (baseline.fat - FLOORS.fat) * 9));
  rem -= fatDrop;
  return finish(baseline.carbs - carbDrop / 4, baseline.fat - fatDrop / 9, rem > 1e-9);
}
export function roundToServing(qty: number, unit: FoodComponent["unit"]): number {
  if (!(qty > 0)) return 0;
  const step = SERVING_STEP[unit];
  return step === undefined ? qty : Math.max(step, Math.round(qty / step) * step);
}
function scaledServing(qty: number, scaleFactor: number, unit: FoodComponent["unit"]): number {
  const rounded = roundToServing(qty * scaleFactor, unit);
  return (scaleFactor < 1 && rounded > qty) || (scaleFactor > 1 && rounded < qty) ? qty : rounded;
}
function scaleMatching(
  components: FoodComponent[], scaleFactor: number, matches: (role: FoodComponent["role"]) => boolean,
): FoodComponent[] {
  return components.map((c) => {
    if (!matches(c.role)) return { ...c, macros: { ...c.macros } };
    const qty = scaledServing(c.qty, scaleFactor, c.unit);
    const ratio = c.qty === 0 ? 0 : qty / c.qty;
    const protein = Math.round(c.macros.protein * ratio);
    const carbs = Math.round(c.macros.carbs * ratio);
    const fat = Math.round(c.macros.fat * ratio);
    return { ...c, qty, macros: { protein, carbs, fat, kcal: macroKcal({ protein, carbs, fat }) } };
  });
}
export const scaleComponents = (components: FoodComponent[], scaleFactor: number): FoodComponent[] =>
  scaleMatching(components, scaleFactor, (role) => role === "carb" || role === "fat");
export const scaleProteinComponents = (components: FoodComponent[], scaleFactor: number): FoodComponent[] =>
  scaleMatching(components, scaleFactor, (role) => role === "protein");
