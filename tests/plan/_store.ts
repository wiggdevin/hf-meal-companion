import { IDBFactory } from "fake-indexeddb";
import { plannedSlotIds, resolveDay, scaledSlotTarget } from "@/lib/resolve";
import { __resetStoreCache, defaultStore } from "@/lib/store";
import { resetTestAccount } from "@/tests/helpers/account";
import type { FoodComponent, LoggedFood, Macros, SlotId, SlotOverride, Store } from "@/lib/types";

export const ZERO_MACROS: Macros = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
export const makeMacros = (kcal: number, p = kcal / 20, c = kcal / 10, f = kcal / 45): Macros =>
  ({ kcal, protein: p, carbs: c, fat: f });
export const makeComp = (name: string, kcal: number, over: Partial<FoodComponent> = {}): FoodComponent =>
  ({ name, qty: 1, unit: "whole", role: "free", macros: makeMacros(kcal), ...over });
export const WHOLE_MILK: FoodComponent =
  { name: "Whole milk", qty: 1, unit: "cup", role: "free", macros: { kcal: 168, protein: 8, carbs: 12, fat: 9 } };
export const savedOverride = (components: FoodComponent[], title?: string, extra: Partial<SlotOverride> = {}): SlotOverride =>
  ({ baseMealId: null, components, ...(title ? { title } : {}), ...extra });
export const sumMacros = (list: Macros[]): Macros => list.reduce(
  (a, m) => ({ kcal: a.kcal + m.kcal, protein: a.protein + m.protein, carbs: a.carbs + m.carbs, fat: a.fat + m.fat }),
  { ...ZERO_MACROS });
export function makePlanStore(
  dayMacros: Macros,
  opts: { meals?: number; weekdays?: number[]; foods?: Store["foods"]; extra?: Partial<Store["settings"]> } = {},
): Store {
  const store = defaultStore();
  if (opts.foods) store.foods = opts.foods;
  store.settings = {
    ...store.settings, trainingWeekdays: opts.weekdays ?? [], ...(opts.meals ? { mealsPerDay: opts.meals } : {}),
    ruleReviewReady: true, activeTargetProfile: { revision: 1, training: dayMacros, rest: dayMacros,
      pins: { trainingKcal: null, restKcal: null, proteinG: null } }, ...opts.extra,
  } as Store["settings"];
  return store;
}
export function makeLog(
  id: string, date: string, kcal: number, slot?: LoggedFood["slot"], over: Partial<LoggedFood> = {},
): LoggedFood {
  return { id, foodId: "f", name: "Pasta", portionLabel: "1 plate", qty: 1, grams: 300,
    macros: { kcal, protein: kcal / 20, carbs: kcal / 8, fat: kcal / 45 },
    at: `${date}T13:00:00Z`, ...(slot ? { slot } : {}), ...over };
}
export const slotKcal = (s: Store, d: string, slot: SlotId) => scaledSlotTarget(s, d, "rest", slot)?.kcal;
export const slotCard = (s: Store, d: string, slot: SlotId) => resolveDay(s, d).slots.find((x) => x.slot === slot)!;
export const restSlots = (s: Store, d: string) => plannedSlotIds(s, d, "rest");
export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export async function resetLocalPlanState() {
  const handle = await resetTestAccount();
  globalThis.indexedDB = new IDBFactory();
  globalThis.localStorage?.clear?.();
  __resetStoreCache();
  return handle;
}
