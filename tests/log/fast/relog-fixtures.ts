/** Shared entries for the fast re-log tests (tests/log/fast, tests/today). */
import type { LoggedFood, LoggedItem } from "@/lib/types";
export const EGG = "aaaaaaaa-0000-4000-8000-000000000001", RICE = "aaaaaaaa-0000-4000-8000-000000000002";
const ZERO = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
export const item = (ref: string, grams: number, seq = 1): LoggedItem => ({
  id: crypto.randomUUID(), seq, food_ref_id: ref, grams, qty: grams, unit: "g", snapshot: {},
  foodId: ref, name: ref === EGG ? "Egg" : "Rice", portionLabel: "g", macros: ZERO,
});
export const entry = (id: string, at: string, items: LoggedItem[], extra: Partial<LoggedFood> = {}): LoggedFood => ({
  id, foodId: "x", name: "Eggs", slot: "meal-1", portionLabel: "2 eggs", qty: 1, grams: 100,
  macros: { kcal: 100, protein: 10, carbs: 0, fat: 5 }, items, rev: 1, at, ...extra,
});
