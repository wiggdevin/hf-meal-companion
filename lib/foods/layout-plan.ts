/** Memoized daily meal-plate layout built from the account's eligible foods and targets. */
import type { Food } from "@/lib/foods";
import { planDay, type DayPlan, type QuickRanking } from "@/lib/meals/day";
import { plateMinutes, QUICK_MINUTES } from "@/lib/plan/prep-minutes";
import type { OccasionOverrides } from "@/lib/meals/occasion";
import type { FocusRanking, Plate } from "@/lib/meals/plate";
import { evidenceKey, type MealEvidence } from "@/lib/meals/snapshot";
import { cuisineKey, cuisineRanking, type CuisineRanking } from "@/lib/meals/cuisine";
import { plateChips, type OpenWorldInputs } from "@/lib/meals/open-world";
import type { FoodComponent, Macros, Meal, SlotId } from "@/lib/types";

export { usableForGeneration } from "@/lib/meals/pool";
export type LayoutSlot = { id: SlotId; target: Macros; clock?: string | null };
export type LayoutFocus = FocusRanking & { id: string };
export type LayoutResult = { meals: { slot: SlotId; meal: Meal }[]; shortages: DayPlan["shortages"]; misses: DayPlan["misses"] };

export const QUICK_PLATES: QuickRanking = { maxMinutes: QUICK_MINUTES, minutesOf: plateMinutes };
const MEMO_SIZE = 12, memo = new Map<string, DayPlan>();
const memoKey = (date: string, slots: readonly LayoutSlot[], foods: Record<string, Food>, overrides?: OccasionOverrides, evidence?: MealEvidence | null, open?: OpenWorldInputs, focus?: LayoutFocus, cuisine?: CuisineRanking, quick?: boolean) =>
  JSON.stringify([
    date, slots, overrides ?? null,
    Object.values(foods).map((f) => [f.id, f.name, f.role, f.status, f.unit, f.perUnit.protein, f.perUnit.carbs, f.perUnit.fat, ...(quick ? [f.noCook === true] : [])].join("|")).sort().join(";"),
    evidenceKey(evidence), ...(open ? [open.key] : []), ...(focus ? [`focus:${focus.id}`] : []), ...(cuisine ? [`cuisine:${cuisineKey(cuisine)}`] : []), ...(quick ? ["quick"] : []),
  ]);

/** A plate as the lines of a meal. */
export const plateLines = (plate: Plate): FoodComponent[] => plate.components.map((p) => ({ ...p, macros: { ...p.macros } }));

export function planMealsForDay(
  date: string, slots: readonly LayoutSlot[], foods: Record<string, Food>, overrides?: OccasionOverrides,
  evidence?: MealEvidence | null, open?: OpenWorldInputs, focus?: LayoutFocus, cuisines?: readonly string[] | null, quick?: boolean,
): LayoutResult {
  const cuisine = cuisineRanking(cuisines), key = memoKey(date, slots, foods, overrides, evidence, open, focus, cuisine, quick);
  let plan = memo.get(key);
  if (!plan) {
    plan = quick ? planDay(date, slots, foods, overrides, evidence, open?.taste, open?.ranking, focus, cuisine, QUICK_PLATES)
      : cuisine ? planDay(date, slots, foods, overrides, evidence, open?.taste, open?.ranking, focus, cuisine)
      : open ? planDay(date, slots, foods, overrides, evidence, open.taste, open.ranking, focus)
      : focus ? planDay(date, slots, foods, overrides, evidence, undefined, undefined, focus)
      : planDay(date, slots, foods, overrides, evidence);
    if (memo.size >= MEMO_SIZE) memo.delete(memo.keys().next().value as string);
    memo.set(key, plan);
  }
  return {
    meals: plan.plates.map(({ slot, plate }) => {
      const reasons = open ? plateChips(plate, open.chips) : [];
      return { slot, meal: { id: `suggested:${date}:${slot}`, name: plate.name, slot, components: plateLines(plate), macros: { ...plate.macros }, prepMinutes: 0, tags: [], ...(reasons.length ? { reasons } : {}) } };
    }),
    shortages: plan.shortages.map(({ slot, shortage }) => ({ slot, shortage: { missing: [...shortage.missing], reason: shortage.reason } })),
    misses: plan.misses.map((miss) => ({ ...miss })),
  };
}
export const layoutMealsForDay = (date: string, slots: readonly LayoutSlot[], foods: Record<string, Food>, evidence?: MealEvidence | null) =>
  planMealsForDay(date, slots, foods, undefined, evidence).meals;
