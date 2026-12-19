/** Deterministic date → meal rotation with per-role indices and same-day triple avoidance. */
import { composeMeal, eatsByRole, picksFromId, rotationPool, type Food } from "./foods";
import { getMealOptions, isMealSlot, SLOT_TARGETS } from "./meals";
import { dayTypeFor, slotListFor } from "./plan";
import { ROTATION_EPOCH, type DayType, type Meal, type SlotId, type StoredDay } from "./types";
const SLOT_PHASE: Record<string, number> = {
  coffee: 0, "pouches-pre": 1, "post-refuel": 1, "meal-1": 0, "meal-2": 2, "meal-3": 4, "hot-chocolate": 0,
};
export function poolFor(dayType: DayType, slot: SlotId, foods?: Record<string, Food>): Meal[] {
  if (!isMealSlot(slot)) return getMealOptions(dayType, slot);
  const target = SLOT_TARGETS[dayType][slot];
  return target ? rotationPool(dayType, slot, target, foods ?? {}) : [];
}
export function daysSinceEpoch(date: string, epoch: string = ROTATION_EPOCH): number {
  const [ey, em, ed] = epoch.split("-").map(Number);
  const [dy, dm, dd] = date.split("-").map(Number);
  return Math.round((Date.UTC(dy, dm - 1, dd) - Date.UTC(ey, em - 1, ed)) / 86_400_000);
}
const wrap = (n: number, mod: number) => (mod <= 0 ? 0 : ((n % mod) + mod) % mod);
export const rotationIndex = (date: string, poolSize: number, slot?: SlotId): number =>
  wrap(daysSinceEpoch(date) + (slot ? SLOT_PHASE[slot] ?? 0 : 0), poolSize);
const roleIndex = (date: string, slot: SlotId, count: number, attempt: number) =>
  wrap(daysSinceEpoch(date) + (SLOT_PHASE[slot] ?? 0) + attempt, count);
export const mealFor = (
  date: string, slot: SlotId, opts: { dayType?: DayType; stored?: StoredDay; foods?: Record<string, Food> } = {},
): Meal | null => mealsForDay(date, opts.stored, opts.dayType, opts.foods).find((d) => d.slot === slot)?.meal ?? null;
const ingredientsOf = (meal: Meal) => meal.components.filter((c) => c.role !== "free").map((c) => c.name);
export function mealsForDay(
  date: string, stored?: StoredDay, dayTypeOverride?: DayType, foods?: Record<string, Food>,
): { slot: SlotId; meal: Meal }[] {
  const dayType = dayTypeOverride ?? dayTypeFor(date, stored?.dayTypeOverride);
  const out: { slot: SlotId; meal: Meal }[] = [];
  const used = new Map<string, number>();
  const take = (meal: Meal) => { for (const name of ingredientsOf(meal)) used.set(name, (used.get(name) ?? 0) + 1); };
  const wouldTriple = (meal: Meal) => ingredientsOf(meal).some((name) => (used.get(name) ?? 0) >= 2);
  const firstClean = (length: number, at: (i: number) => Meal): Meal => {
    for (let i = 0; i < length; i++) {
      const candidate = at(i);
      if (!wouldTriple(candidate)) return candidate;
    }
    return at(0);
  };
  for (const slot of slotListFor(dayType)) {
    const pool = poolFor(dayType, slot, foods);
    if (!pool.length) continue;
    const swappedId = stored?.swaps?.[slot];
    if (swappedId) {
      const target = SLOT_TARGETS[dayType][slot];
      const picks = foods && target ? picksFromId(swappedId, foods) : null;
      const swapped = picks ? composeMeal(slot, target!, picks) : pool.find((m) => m.id === swappedId);
      if (swapped) { out.push({ slot, meal: swapped }); take(swapped); continue; }
    }
    const target = foods && isMealSlot(slot) ? SLOT_TARGETS[dayType][slot] : undefined;
    let chosen: Meal;
    if (foods && target) {
      // Independent per-role indices so changing one role pool never reshuffles the others.
      const { protein: P, carb: C, fat: F } = eatsByRole(foods);
      chosen = firstClean(pool.length, (i) => composeMeal(slot, target, {
        protein: P.length ? P[roleIndex(date, slot, P.length, i)] : null,
        carb: C.length ? C[roleIndex(date, slot, C.length, i)] : null,
        fat: F.length ? F[roleIndex(date, slot, F.length, i)] : null,
      }));
    } else {
      const start = rotationIndex(date, pool.length, slot);
      chosen = firstClean(pool.length, (i) => pool[(start + i) % pool.length]);
    }
    out.push({ slot, meal: chosen });
    take(chosen);
  }
  return out;
}
