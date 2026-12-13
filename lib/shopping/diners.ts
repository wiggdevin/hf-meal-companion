/**
 * Per-meal diner counts (JADOS 04a / JD-009): optional diners override per covered meal slot or
 * occasion. Absent means the period's own `people` count, so older clients and lists behave
 * identically. Pure; no I/O.
 */
import type { Occasion } from "@/lib/meals/occasion";

export const MIN_DINERS = 1;
export const MAX_DINERS = 30;

export const MEAL_PEOPLE_KEYS = [
  "breakfast", "lunch", "dinner", "snack",
  "meal-1", "meal-2", "meal-3", "meal-4", "meal-5", "meal-6",
] as const;

export type MealPeopleKey = (typeof MEAL_PEOPLE_KEYS)[number];
export type MealPeople = Partial<Record<MealPeopleKey, number>>;

const KEY_SET: ReadonlySet<string> = new Set(MEAL_PEOPLE_KEYS);

export function isMealPeopleKey(value: string): value is MealPeopleKey {
  return KEY_SET.has(value);
}

/** Valid whole-number diner count in [1, 30], matching the period's own boundary limits. */
export function isValidDinerCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value)
    && value >= MIN_DINERS && value <= MAX_DINERS;
}

/**
 * Returns a clean `MealPeople` object when at least one valid entry is present, else `undefined`.
 * Returning `undefined` for null/empty keeps wire payloads without per-meal overrides unchanged.
 */
export function normalizeMealPeople(raw: unknown): MealPeople | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: MealPeople = {};
  let count = 0;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const normalized = key.trim().toLowerCase();
    if (!isMealPeopleKey(normalized)) continue;
    const numeric = typeof value === "number" ? value : Number(value);
    if (!isValidDinerCount(numeric)) continue;
    out[normalized] = numeric;
    count += 1;
  }
  return count > 0 ? out : undefined;
}

/**
 * Resolves the diner count for one planned or kept meal slot.
 * Precedence: explicit `slot.people` → `period.mealPeople[slot.slotId]` →
 * `period.mealPeople[slot.coverageKey]` → `period.mealPeople[slot.occasion]` → `period.people`.
 * Returns `dinerKey` only when an override from `period.mealPeople` supplied the count.
 */
export function dinersForSlot(
  period: { people: number; mealPeople?: MealPeople | null },
  slot: { slotId: string; occasion?: Occasion; coverageKey?: MealPeopleKey; people?: number },
): { diners: number; dinerKey?: MealPeopleKey } {
  if (typeof slot.people === "number" && Number.isFinite(slot.people) && slot.people > 0) {
    return { diners: slot.people };
  }
  const map = period.mealPeople;
  if (map) {
    if (isMealPeopleKey(slot.slotId) && isValidDinerCount(map[slot.slotId])) {
      return { diners: map[slot.slotId]!, dinerKey: slot.slotId };
    }
    if (slot.coverageKey && isValidDinerCount(map[slot.coverageKey])) {
      return { diners: map[slot.coverageKey]!, dinerKey: slot.coverageKey };
    }
    if (slot.occasion && slot.occasion !== "other" && isMealPeopleKey(slot.occasion)
      && isValidDinerCount(map[slot.occasion])) {
      return { diners: map[slot.occasion]!, dinerKey: slot.occasion };
    }
  }
  return { diners: period.people };
}

/** Drops per-meal diner entries whose meal was removed from `mealCoverage`. */
export function pruneMealPeople(
  mealPeople: MealPeople | undefined | null,
  mealCoverage: readonly string[],
): MealPeople | undefined {
  if (!mealPeople) return undefined;
  const allowed = new Set(mealCoverage.map((item) => item.trim().toLowerCase()));
  const next: MealPeople = {};
  let count = 0;
  for (const [key, value] of Object.entries(mealPeople)) {
    if (isMealPeopleKey(key) && allowed.has(key) && isValidDinerCount(value)) {
      next[key] = value;
      count += 1;
    }
  }
  return count > 0 ? next : undefined;
}
