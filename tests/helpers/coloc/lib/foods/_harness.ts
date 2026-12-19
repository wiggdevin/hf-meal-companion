import type { Food } from "@/lib/foods";
import { defaultStore } from "@/lib/store";
import type { Store } from "@/lib/types";
export const EMPTY_RULES = { avoid_allergens: [] as string[], avoid_food_ref_ids: [] as string[],
  banned_categories: [] as string[], conditions: [] as string[], notes: null };
export const makeFood = (id: string, overrides: Partial<Food> = {}): Food => ({ id, name: id, role: "protein", unit: "oz",
  perUnit: { protein: 10, carbs: 0, fat: 1 }, status: "eats", updatedAt: "2026-09-27", ...overrides });
export function targetStore(kcal: number, fat = 72): Store {
  const s = defaultStore(); const m = { kcal, protein: 140, carbs: Math.round((kcal - 560 - fat * 9) / 4), fat };
  s.settings = { ...s.settings, onboardedAt: "2026-09-26T12:00:00Z", trainingWeekdays: [], ruleReviewReady: true,
    activeTargetProfile: { revision: 1, training: m, rest: { ...m }, pins: { trainingKcal: null, restKcal: null, proteinG: null } } };
  return s;
}
