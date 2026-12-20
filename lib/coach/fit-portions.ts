import type { ComposedItem, ComposedMeal } from "@/lib/coach/compose";
import { round1, sumMacros } from "@/lib/coach/compose-item";
import { FIT_TOLERANCE, MAX_GRAMS, fitsTarget, macrosFor, roleOf, type MealMacros } from "@/lib/coach/compose-size";
import { partFromRole, portionBand, type PortionBand } from "@/lib/coach/portion-bands";

export { sumMacros };
const KEYS = ["kcal", "protein", "carbs", "fat"] as const;
type Key = (typeof KEYS)[number];
const SHRINK = 0.5, GROW = 2, PROTEIN_SHRINK = 0.75, SWEEPS = 120, REWEIGHT_ROUNDS = 10, AIM = FIT_TOLERANCE * 0.8;
const BASE_WEIGHT: Record<Key, number> = { kcal: 1, protein: 2, carbs: 1, fat: 1 };
export const UNIT_COUNT_STEP = 50;
export type ProteinAim = { from: number; aim: number };

export function perGram(item: ComposedItem): Record<Key, number> {
  const protein = (item.proteinPer100g ?? 0) / 100, carbs = (item.carbsPer100g ?? 0) / 100, fat = (item.fatPer100g ?? 0) / 100;
  return { kcal: item.kcalPer100g != null ? item.kcalPer100g / 100 : protein * 4 + carbs * 4 + fat * 9, protein, carbs, fat };
}
/** Box-bounded weighted least squares on relative misses via coordinate descent. */
export function solve(density: Record<Key, number>[], start: number[], lo: number[], hi: number[], target: MealMacros): number[] {
  const keys = KEYS.filter((k) => target[k] > 0), weight: Record<Key, number> = { ...BASE_WEIGHT }, grams = [...start];
  const total = (k: Key) => density.reduce((s, d, j) => s + d[k] * grams[j], 0);
  for (let round = 0; round < REWEIGHT_ROUNDS; round += 1) {
    for (let sweep = 0; sweep < SWEEPS; sweep += 1) {
      for (let i = 0; i < grams.length; i += 1) {
        let num = 0, den = 0;
        for (const k of keys) {
          const scale = weight[k] / (target[k] * target[k]);
          num += scale * density[i][k] * (total(k) - target[k]);
          den += scale * density[i][k] * density[i][k];
        }
        if (den > 0) grams[i] = Math.min(hi[i], Math.max(lo[i], grams[i] - num / den));
      }
    }
    const misses = keys.filter((k) => Math.abs(total(k) - target[k]) > target[k] * AIM);
    if (misses.length === 0) break;
    for (const k of misses) weight[k] *= 4;
  }
  return grams;
}
export function snap(value: number, lo: number, hi: number, step: number): number {
  const low = Math.ceil(lo / step - 1e-9) * step, high = Math.floor(hi / step + 1e-9) * step;
  return low > high ? Math.min(hi, Math.max(lo, value)) : Math.min(high, Math.max(low, Math.round(value / step) * step));
}
export const isProteinItem = (item: ComposedItem) =>
  item.part !== undefined ? item.part === "anchor" || item.part === "protein" : roleOf(item) === "protein";

/** Restrict protein items to lie between current grams and protein-target grams (never calorie slack). */
export function boundProtein(items: ComposedItem[], grams: number[], lo: number[], hi: number[], target: MealMacros): (ProteinAim | null)[] {
  const flags = items.map(isProteinItem), per = items.map(perGram);
  const carried = (own: boolean) => grams.reduce((t, g, i) => t + (flags[i] === own ? per[i].protein * g : 0), 0);
  const own = carried(true), aims: (ProteinAim | null)[] = items.map(() => null);
  if (target.protein <= 0 || own <= 0) return aims;
  const ratio = Math.max(0, (target.protein - carried(false)) / own);
  grams.forEach((g, i) => {
    if (!flags[i]) return;
    aims[i] = { from: g, aim: g * ratio };
    const low = Math.max(lo[i], Math.min(g, g * ratio)), high = Math.min(hi[i], Math.max(g, g * ratio));
    const edge = high < lo[i] ? lo[i] : hi[i];
    lo[i] = low <= high ? low : edge; hi[i] = low <= high ? high : edge;
  });
  return aims;
}
export function stepTowardAim(value: number, lo: number, hi: number, band: PortionBand, aim: ProteinAim): number {
  const { step } = band, first = Math.ceil(band.min / step - 1e-9) * step, last = Math.floor(band.max / step + 1e-9) * step;
  const wrongWay = (g: number) => (aim.aim > aim.from && g < aim.from) || (aim.aim < aim.from && g > aim.from);
  return [Math.floor(lo / step + 1e-9) * step, Math.ceil(hi / step + 1e-9) * step]
    .filter((g) => g >= first && g <= last && !wrongWay(g))
    .sort((a, b) => Math.abs(a - aim.aim) - Math.abs(b - aim.aim))[0] ?? snap(value, band.min, band.max, step);
}
const topProtein = (items: ComposedItem[]) => items.reduce((best, item, i) => (item.macros.protein > items[best].macros.protein ? i : best), 0);
export const isUnitCount = (band: PortionBand) => band.step >= UNIT_COUNT_STEP;
export const bandOf = (item: ComposedItem): PortionBand => portionBand(item.name, item.part ?? partFromRole(roleOf(item)));

export function fitNamedMealPortions(meal: ComposedMeal): ComposedMeal {
  if (meal.fitsTarget || meal.items.length === 0) return meal;
  const density = meal.items.map(perGram);
  const lo = meal.items.map((item) => Math.max(item.grams * (roleOf(item) === "protein" ? PROTEIN_SHRINK : SHRINK), Math.min(item.grams, bandOf(item).min)));
  const hi = meal.items.map((item) => Math.max(item.grams, Math.min(MAX_GRAMS, item.grams * GROW, bandOf(item).max)));
  boundProtein(meal.items, meal.items.map((item) => item.grams), lo, hi, meal.target);
  meal.items.forEach((item, i) => { if (isUnitCount(bandOf(item)) && item.grams % bandOf(item).step === 0) { lo[i] = item.grams; hi[i] = item.grams; } });
  const grams = solve(density, meal.items.map((item) => item.grams), lo, hi, meal.target), main = topProtein(meal.items);
  for (const step of [1, 0.1]) {
    const items = meal.items.map((item, i) => {
      const exact = round1(Math.max(Math.min(step, hi[i]), snap(grams[i], lo[i], hi[i], step)));
      return { ...item, grams: exact, macros: macrosFor(item, exact) };
    });
    const totals = sumMacros(items);
    if (!fitsTarget(totals, meal.target)) continue;
    return items[topProtein(items)].macros.protein > items[main].macros.protein ? meal : { ...meal, items, totals, fitsTarget: true, fitNote: null };
  }
  return meal;
}
export function sizeWithinBands(items: ComposedItem[], target: MealMacros, start: number[], pinned: readonly boolean[] = []): ComposedItem[] {
  const bands = items.map(bandOf), lo = bands.map((b, i) => (pinned[i] ? Math.min(b.max, Math.max(b.min, start[i])) : b.min));
  const hi = bands.map((b, i) => (pinned[i] ? lo[i] : b.max)), seed = start.map((g, i) => Math.min(hi[i], Math.max(lo[i], g)));
  const aims = boundProtein(items, seed, lo, hi, target), density = items.map(perGram);
  let grams = solve(density, seed, lo, hi, target);
  const place = (value: number, i: number) => {
    const { step, min, max } = bands[i];
    if (Math.ceil(lo[i] / step - 1e-9) <= Math.floor(hi[i] / step + 1e-9)) return snap(value, lo[i], hi[i], step);
    return aims[i] ? stepTowardAim(value, lo[i], hi[i], bands[i], aims[i]) : snap(value, min, max, step);
  };
  const coarse = bands.map(isUnitCount);
  if (coarse.some(Boolean)) {
    const held = grams.map((v, i) => (coarse[i] ? place(v, i) : v));
    grams = solve(density, held, lo.map((v, i) => (coarse[i] ? held[i] : v)), hi.map((v, i) => (coarse[i] ? held[i] : v)), target);
  }
  return items.map((item, i) => { const rounded = coarse[i] ? grams[i] : place(grams[i], i); return { ...item, grams: rounded, macros: macrosFor(item, rounded) }; });
}
