import type { Occasion } from "@/lib/meals/occasion";

export const MIN_DINERS = 1;
export const MAX_DINERS = 30;
export const MEAL_PEOPLE_KEYS = [
  "breakfast", "lunch", "dinner", "snack", "meal-1", "meal-2", "meal-3", "meal-4", "meal-5", "meal-6",
] as const;
export type MealPeopleKey = (typeof MEAL_PEOPLE_KEYS)[number];
export type MealPeople = Partial<Record<MealPeopleKey, number>>;

const KEY_SET: ReadonlySet<string> = new Set(MEAL_PEOPLE_KEYS);
export const isMealPeopleKey = (value: string): value is MealPeopleKey => KEY_SET.has(value);
export const isValidDinerCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= MIN_DINERS && value <= MAX_DINERS;

function filterMealPeople(raw: unknown, keep: (key: MealPeopleKey) => boolean): MealPeople | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: MealPeople = {};
  let count = 0;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (isMealPeopleKey(k) && keep(k) && isValidDinerCount(v)) { out[k] = v; count += 1; }
  }
  return count > 0 ? out : undefined;
}
export const normalizeMealPeople = (raw: unknown) => filterMealPeople(raw, () => true);
export const pruneMealPeople = (mealPeople: MealPeople | undefined | null, mealCoverage: readonly string[]) => {
  const allowed = new Set(mealCoverage.map((i) => i.trim().toLowerCase()));
  return filterMealPeople(mealPeople, (k) => allowed.has(k));
};

export function dinersForSlot(
  period: { people: number; mealPeople?: MealPeople | null },
  slot: { slotId: string; occasion?: Occasion; coverageKey?: MealPeopleKey; people?: number },
): { diners: number; dinerKey?: MealPeopleKey } {
  if (typeof slot.people === "number" && Number.isFinite(slot.people) && slot.people > 0) return { diners: slot.people };
  const map = period.mealPeople;
  if (map) {
    for (const k of [slot.slotId, slot.coverageKey, slot.occasion && slot.occasion !== "other" ? slot.occasion : undefined]) {
      if (k && isMealPeopleKey(k) && isValidDinerCount(map[k])) return { diners: map[k]!, dinerKey: k };
    }
  }
  return { diners: period.people };
}
