/** Sizes a plate's rows inside portion bands to hit a slot target (protein-first, fat-last). Pure. */
import { componentFor, type Food } from "@/lib/foods";
import { componentFoodKey } from "@/lib/meals/food-key";
import { unitBand, type Part, type UnitBand } from "@/lib/meals/parts";
import { macroKcal, roundToServing, SERVING_STEP } from "@/lib/scaling";
import type { FoodComponent, Macros } from "@/lib/types";

export type PlateRow = { food: Food; part: Part };
export type SizedRow = PlateRow & { qty: number; component: FoodComponent };
export const sizePlateStats = { calls: 0 };

const clamp = (v: number, band: UnitBand) => Math.min(band.hi, Math.max(band.lo, v));
const kcalPer = (row: PlateRow) => macroKcal(row.food.perUnit);

export function roundWithin(qty: number, unit: Food["unit"], band: UnitBand): number | null {
  const step = SERVING_STEP[unit] ?? 1;
  let rounded = roundToServing(qty, unit);
  while (rounded > band.hi + 1e-9 && rounded - step > 1e-9) rounded = roundToServing(rounded - step, unit);
  if (rounded > band.hi + 1e-9) return null;
  if (rounded < band.lo * 0.8 - 1e-9) {
    const up = roundToServing(rounded + step, unit);
    if (up > band.hi + 1e-9 || up < band.lo * 0.8 - 1e-9) return null;
    rounded = up;
  }
  return rounded > 0 ? rounded : null;
}

export function sizePlate(rows: readonly PlateRow[], target: Macros): SizedRow[] | null {
  sizePlateStats.calls += 1;
  const bands = rows.map((r) => unitBand(r.food, r.part));
  if (bands.some((b) => b === null)) return null;
  const band = (i: number) => bands[i] as UnitBand;
  const qty = rows.map((_, i) => band(i).typical);
  const idx = (parts: Part[]) => rows.flatMap((r, i) => (parts.includes(r.part) ? [i] : []));
  const [anchor, second, carbs, fats] = [idx(["anchor"]), idx(["protein"]), idx(["starch", "fruit"]), idx(["fat"])];
  const sumOf = (key: "protein" | "carbs" | "fat" | "kcal", skip: number[] = []) =>
    rows.reduce((t, r, i) => (skip.includes(i) ? t : t + qty[i] * (key === "kcal" ? kcalPer(r) : r.food.perUnit[key])), 0);
  for (let pass = 0; pass < 3; pass += 1) {
    for (const i of anchor) qty[i] = clamp((target.protein - sumOf("protein", [...anchor, ...second])) / rows[i].food.perUnit.protein, band(i));
    for (const i of second) { const need = target.protein - sumOf("protein", second); qty[i] = need > 0 ? clamp(need / rows[i].food.perUnit.protein, band(i)) : band(i).lo; }
    const carbNeed = target.carbs - sumOf("carbs", carbs);
    for (const i of carbs) qty[i] = clamp((carbs.length === 1 ? carbNeed : carbNeed * (rows[i].part === "fruit" ? 0.35 : 0.65)) / rows[i].food.perUnit.carbs, band(i));
    const kcalLeft = target.kcal - sumOf("kcal", fats);
    for (const i of fats) qty[i] = clamp(kcalLeft / fats.length / kcalPer(rows[i]), band(i));
  }
  const adjust = (order: number[], grow: boolean) => {
    for (const i of order) {
      const gap = target.kcal - sumOf("kcal");
      if (grow ? gap <= 0 : gap >= 0) return;
      qty[i] = grow ? Math.min(band(i).hi, qty[i] + gap / kcalPer(rows[i])) : Math.max(band(i).lo, qty[i] + gap / kcalPer(rows[i]));
    }
  };
  adjust([...carbs, ...fats, ...anchor, ...second], true);
  adjust([...fats, ...carbs], false);
  const rounded = qty.slice();
  for (let i = 0; i < rows.length; i += 1) {
    if (rows[i].part === "fat") continue;
    const v = roundWithin(qty[i], rows[i].food.unit, band(i));
    if (v === null) return null;
    rounded[i] = v;
  }
  // Round fat last so it absorbs rounding drift from the other items.
  const fixedKcal = rows.reduce((t, r, i) => (r.part === "fat" ? t : t + macroKcal(componentFor(r.food, rounded[i]).macros)), 0);
  for (const i of fats) {
    const v = roundWithin(clamp((target.kcal - fixedKcal) / fats.length / kcalPer(rows[i]), band(i)), rows[i].food.unit, band(i));
    if (v === null) return null;
    rounded[i] = v;
  }
  return rows.map((row, i) => {
    const key = componentFoodKey(row.food);
    return { ...row, qty: rounded[i], component: { ...componentFor(row.food, rounded[i]), ...(key ? { foodKey: key } : {}) } };
  });
}

export const totalOf = (rows: readonly { component: FoodComponent }[]): Macros =>
  rows.reduce((s, { component: { macros: m } }) => ({ kcal: s.kcal + m.kcal, protein: s.protein + m.protein, carbs: s.carbs + m.carbs, fat: s.fat + m.fat }), { kcal: 0, protein: 0, carbs: 0, fat: 0 });
// Within 3% is serving rounding, not a protein shortfall.
export const proteinShortfallFit = (protein: number, targetProtein: number) =>
  Math.exp(-Math.max(0, (targetProtein > 0 ? Math.max(0, targetProtein - protein) / targetProtein : 0) - 0.03) / 0.08);
export const proteinFit = (m: Macros, t: Macros) => (t.kcal > 0 ? proteinShortfallFit(m.protein, t.protein) : 0);
export const shapeFit = (m: Macros, t: Macros) => !(t.kcal > 0) ? 0
  : Math.exp(-Math.abs(m.kcal - t.kcal) / t.kcal / 0.08) * Math.exp(-(Math.abs(m.carbs - t.carbs) / Math.max(t.carbs, 20) + Math.abs(m.fat - t.fat) / Math.max(t.fat, 10)) / 3);
export const macroFit = (m: Macros, t: Macros) => proteinFit(m, t) * shapeFit(m, t);
export const fitsTarget = (m: Macros, t: Macros) => t.kcal > 0 && Math.abs(m.kcal - t.kcal) <= t.kcal * 0.1 && m.protein >= t.protein * 0.9;
