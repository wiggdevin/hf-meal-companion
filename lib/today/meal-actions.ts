/** Pure Today slot-card mutations: add, clear, remove, and restore meal overrides. */
import { shiftTime, slotListFor } from "@/lib/plan";
import { plannedSlotIds } from "@/lib/resolve";
import type { DayType, ResolvedSlot, SlotId, SlotOverride, Store } from "@/lib/types";

const MEALS: SlotId[] = ["meal-1", "meal-2", "meal-3", "meal-4", "meal-5", "meal-6"];

export function nextMealSlot(store: Store, date: string, dayType: DayType): SlotId | null {
  const regular = new Set(slotListFor(dayType, store.settings, date));
  const visible = new Set(plannedSlotIds(store, date, dayType));
  return MEALS.find((id) => !regular.has(id) && !visible.has(id)) ?? null;
}

export function addedMealTime(slots: ResolvedSlot[]): string {
  const previous = slots.filter((s) => s.slot.startsWith("meal-")).map((s) => s.time).sort().at(-1) ?? "12:00";
  const shifted = shiftTime(previous, 150);
  return shifted > "21:30" ? "21:30" : shifted;
}

export const clearMeal = (previous: SlotOverride | undefined, baseMealId: string | null): SlotOverride => ({
  baseMealId: previous ? previous.baseMealId : baseMealId, components: [],
  ...(previous?.time ? { time: previous.time } : {}), ...(previous?.added ? { added: true } : {}), cleared: true,
});

export const removeMeal = (previous: SlotOverride | undefined, baseMealId: string | null): SlotOverride => ({
  ...previous, baseMealId: previous ? previous.baseMealId : baseMealId, components: previous?.components ?? [], removed: true,
});

export function restoreAddedMeal(previous: SlotOverride | undefined, time: string): SlotOverride {
  if (previous?.removed && previous.added) {
    const restored = { ...previous };
    delete restored.removed;
    return restored;
  }
  return { baseMealId: null, components: [], added: true, followPlan: true, time };
}
