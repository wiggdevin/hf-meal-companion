/** Helpers describing frozen eaten slots with or without saved meal lines. Pure. */
import type { FoodComponent, Macros, Meal, SlotId, SlotOverride, StoredDay } from "@/lib/types";

export const EATEN_ESTIMATE_NAME = "Eaten meal (estimate)";
export const EATEN_UNKNOWN_NAME = "Eaten meal (nutrition unknown)";
export const EATEN_LOGGED_NAME = "Eaten meal (counted in your log)";
const ZERO: Macros = { kcal: 0, protein: 0, carbs: 0, fat: 0 };

export const isLoggedShell = (override: SlotOverride | undefined) =>
  !!override && !override.followPlan && !override.cleared && override.components.length === 0 && override.title === EATEN_LOGGED_NAME;

/** A slot while a log stood for its meal: the shell and its Eaten mark. */
export type StoodFor = { slot: SlotId; shell: SlotOverride; eatenAt: string };

// Once a logged shell marks the log as the record, any earlier consumed snapshot stops counting.
export const consumedSnapshot = (day: StoredDay | undefined, id: SlotId) =>
  !day?.eaten?.[id] || isLoggedShell(day.itemOverrides?.[id]) ? undefined : day.consumedSlots?.[id];

export const slotHasOwnLog = (day: Pick<StoredDay, "extras"> | undefined, slot: SlotId) =>
  day?.extras?.some((entry) => entry.slot === slot) ?? false;

export function undescribedEatenSlots(day: StoredDay | undefined, ids: readonly SlotId[]): Set<SlotId> {
  return new Set(ids.filter((id) => {
    const o = day?.itemOverrides?.[id];
    return day?.eaten?.[id] && !consumedSnapshot(day, id) && (!o || (o.followPlan === true && o.components.length === 0));
  }));
}

export function eatenPlanSnapshot(day: StoredDay | undefined, id: SlotId): FoodComponent[] | null {
  const o = day?.itemOverrides?.[id];
  return day?.eaten?.[id] && !consumedSnapshot(day, id) && o?.followPlan === true && !o.cleared && o.components.length > 0 ? o.components : null;
}

export const eatenPlanSnapshotIfUnlogged = (day: StoredDay | undefined, id: SlotId) =>
  slotHasOwnLog(day, id) ? null : eatenPlanSnapshot(day, id);

export function storedEatenLines(day: StoredDay | undefined, id: SlotId): FoodComponent[] | null {
  if (!day?.eaten?.[id]) return null;
  const o = day.itemOverrides?.[id];
  return consumedSnapshot(day, id)?.components ?? eatenPlanSnapshotIfUnlogged(day, id)
    ?? (o && !o.followPlan && !o.cleared && o.components.length > 0 ? o.components : null);
}

export function eatenEstimateMeal(date: string, slot: SlotId, share: Macros | undefined, day?: Pick<StoredDay, "extras">): Meal {
  const logged = slotHasOwnLog(day, slot);
  return {
    id: `eaten:${date}:${slot}`, name: logged ? EATEN_LOGGED_NAME : share ? EATEN_ESTIMATE_NAME : EATEN_UNKNOWN_NAME,
    slot, prepMinutes: 0, tags: [], components: [], macros: share && !logged ? { ...share } : { ...ZERO },
  };
}
