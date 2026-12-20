// Test fixtures for rebalance lib: resolved through resolveDay + projectPanelSlots.
import { projectPanelSlots, type PanelSlot } from "@/lib/plan/panel-slots";
import { resolveDay } from "@/lib/resolve";
import { defaultStore } from "@/lib/store";
import type { FoodComponent, LoggedFood, LoggedItem, Macros, ResolvedDay, SlotId, SlotOverride, Store } from "@/lib/types";

export const DATE = "2026-10-06";
export const macrosOf = (kcal: number): Macros => ({ kcal, protein: kcal / 20, carbs: kcal / 8, fat: kcal / 45 });

export function account(kcal: number | null = 2000, meals = 3): Store {
  const store = defaultStore();
  const day = kcal === null ? undefined : macrosOf(kcal);
  store.settings = {
    ...store.settings, trainingWeekdays: [], mealsPerDay: meals, ruleReviewReady: true,
    activeTargetProfile: day ? { revision: 1, training: day, rest: day, pins: { trainingKcal: null, restKcal: null, proteinG: null } } : null,
  } as Store["settings"];
  return store;
}

export const line = (name: string, kcal: number): FoodComponent => ({ name, qty: 1, unit: "whole", role: "free", macros: macrosOf(kcal) });
export const saved = (kcal: number, title = "Saved meal", extra: Partial<SlotOverride> = {}): SlotOverride => ({ baseMealId: null, title, components: kcal > 0 ? [line(title, kcal)] : [], ...extra });

export function item(energy: { reported?: number; calculated?: number; legacyKcal?: number } = {}, id = "item"): LoggedItem {
  const value = (amount: number) => ({ amount, unit: "kcal", basis: "per_100g" as const });
  const snapshot: LoggedItem["snapshot"] = {
    protein: { amount: 25, unit: "g", basis: "per_100g" },
    ...(energy.reported !== undefined ? { energy_kcal: value(energy.reported) } : {}),
    ...(energy.calculated !== undefined ? { energy_kcal_calc: value(energy.calculated) } : {}),
  } as LoggedItem["snapshot"];
  return { id, seq: 1, food_ref_id: "ref", grams: 100, qty: 1, unit: "g", snapshot, foodId: "f", name: "Food", portionLabel: "100 g", macros: macrosOf(energy.legacyKcal ?? 0) };
}

export function entry(id: string, items: LoggedItem[] | undefined, slot?: SlotId | "snack", extra: Partial<LoggedFood> = {}): LoggedFood {
  const legacy = items?.reduce((sum, row) => sum + row.macros.kcal, 0) ?? 0;
  return { id, foodId: "f", name: "Logged", portionLabel: "1", qty: 1, grams: 100, macros: macrosOf(legacy), at: `${DATE}T12:00:00Z`, ...(items ? { items } : {}), ...(slot ? { slot } : {}), ...extra };
}

export const eatenAt = (slot: SlotId) => ({ [slot]: `${DATE}T12:00:00Z` });
export function build(store: Store, date = DATE): { day: ResolvedDay; slots: PanelSlot[] } {
  const day = resolveDay(store, date);
  return { day, slots: projectPanelSlots(day, store.days[date]) };
}
export const slotOf = (slots: readonly PanelSlot[], id: SlotId): PanelSlot => slots.find((s) => s.slot === id)!;
export const at = (clock: string) => { const [h, m] = clock.split(":").map(Number); return { date: DATE, minutes: h * 60 + m }; };
