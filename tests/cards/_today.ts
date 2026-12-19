/** Shared Today card fixtures and DOM helpers for `today.test.tsx` and `today-one-surface.test.tsx`. */
import { act, screen } from "@testing-library/react";
import { vi } from "vitest";
import { starterChoices, starterDefaultIds, starterFood } from "@/lib/foods/starter";
import { defaultStore } from "@/lib/store";
import { SYNCED_EVENT } from "@/lib/sync/client";
import type { Food } from "@/lib/foods";
import type { Macros, Meal, ResolvedDay, ResolvedSlot, Store } from "@/lib/types";

export const ZERO: Macros = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
export const SLOW = { timeout: 8000 };
export const MEAL: Meal = {
  id: "meal:oats", name: "Oats and berries", slot: "meal-1",
  components: [{ name: "Oats", qty: 80, unit: "g", role: "carb", macros: { kcal: 300, protein: 10, carbs: 54, fat: 6 } }],
  macros: { kcal: 300, protein: 10, carbs: 54, fat: 6 }, prepMinutes: 5, tags: [],
};
export const EMPTY_SLOT: ResolvedSlot = { slot: "meal-1", time: "08:00", label: "Breakfast", meal: null, components: [], macros: ZERO, eaten: false };
export const PLANNED_SLOT: ResolvedSlot = { ...EMPTY_SLOT, meal: MEAL, components: MEAL.components, macros: MEAL.macros };
export const isoDaysAgo = (days: number): string => {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
export const todayStore = (over: Partial<Store> = {}): Store => ({
  version: 1, firstOpenedAt: isoDaysAgo(2), days: {}, foods: {},
  settings: { trainingKcal: null, restKcal: null, proteinG: null, proteinLocked: true, slotTimes: {}, shiftMinutes: 0, changedAt: null }, ...over,
});
export const resolvedDay = (over: Partial<ResolvedDay> = {}): ResolvedDay => ({
  date: isoDaysAgo(0), dayType: "rest", isFloorDay: false, targets: null, slots: [PLANNED_SLOT], extras: [], consumed: ZERO, waterCups: 0, ...over,
});
export const makeFood = (id: string, role: Food["role"], perUnit: Food["perUnit"]): Food =>
  ({ id, name: id, role, unit: "oz", perUnit, status: "eats", updatedAt: "2026-09-27" });
export const setupTodayDom = () => {
  HTMLElement.prototype.scrollTo = () => {};
  vi.stubGlobal("ResizeObserver", class { observe(): void {} unobserve(): void {} disconnect(): void {} });
};
export const cardOf = (slotId = "meal-1") => document.querySelector<HTMLElement>(`[data-slot-card="${slotId}"]`)!;
export const isCardOpen = () => cardOf().querySelector('[aria-expanded="true"]') !== null;
export const dispatchSynced = () => act(async () => { window.dispatchEvent(new Event(SYNCED_EVENT)); });
export const h1Text = () => screen.getByRole("heading", { level: 1 }).textContent;
export function generatedDays(): Store {
  const store = defaultStore();
  const rules = { avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [], conditions: [], notes: null };
  store.foods = Object.fromEntries(starterDefaultIds(starterChoices([], rules)).map((id) => { const f = starterFood(id, "eats"); return [f.id, f]; }));
  const macros = { kcal: 2100, protein: 140, carbs: 223, fat: 72 };
  store.settings = { ...store.settings, onboardedAt: "2026-09-26T12:00:00Z", trainingWeekdays: [], ruleReviewReady: true,
    activeTargetProfile: { revision: 1, training: macros, rest: macros, pins: { trainingKcal: null, restKcal: null, proteinG: null } } } as Store["settings"];
  return store;
}
