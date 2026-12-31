/** Pure preview, 7 days unless told otherwise, of changing `Settings.mealsPerDay` via the real day resolvers. */
import { SLOT_LABELS } from "@/lib/meals";
import { mealCountFor, resolveSlotTimes } from "@/lib/plan";
import { EATEN_ESTIMATE_NAME, EATEN_LOGGED_NAME, EATEN_UNKNOWN_NAME } from "@/lib/plan/eaten-estimate";
import { withAcceptedRecipeSelections } from "@/lib/recipes/accepted-overlay";
import { addDays, clock12, dayName } from "@/lib/recipes-hub/put-in-meal";
import { resolveDay } from "@/lib/resolve";
import type { AcceptedRecipeSelection } from "@/lib/shopping/preview-contract";
import type { SlotId, Store } from "@/lib/types";
export const MIN_MEALS_PER_DAY = 2;
export const MAX_MEALS_PER_DAY = 6;
export const PREVIEW_WINDOW_DAYS = 7;
const GENERIC_EATEN_NAMES = new Set([EATEN_ESTIMATE_NAME, EATEN_LOGGED_NAME, EATEN_UNKNOWN_NAME]);
export type MealSlotSummary = { slot: SlotId; label: string; time: string; clock: string };
export type RemovedSlotImpact = {
  date: string; dayLabel: string; slot: SlotId; slotLabel: string;
  kind: "placed" | "edited" | "eaten" | "time" | "note"; dish: string | null; staysVisible: boolean;
};
export type MealCountChangeSummary = {
  currentCount: number; nextCount: number; direction: "increase" | "decrease" | "none";
  addedMeals: MealSlotSummary[]; removedMeals: MealSlotSummary[];
  keptTimesShift: boolean; nextFirstClock: string | null;
  affectedItems: RemovedSlotImpact[]; hasHiddenOnlyItems: boolean;
};
export const clampMealsPerDay = (value: number): number =>
  Math.min(MAX_MEALS_PER_DAY, Math.max(MIN_MEALS_PER_DAY, Math.round(value)));
export const previewDateRange = (today: string): { start: string; end: string } =>
  ({ start: today, end: addDays(today, PREVIEW_WINDOW_DAYS - 1) });
const toSlotSummary = (slot: SlotId, time: string): MealSlotSummary =>
  ({ slot, label: SLOT_LABELS[slot], time, clock: clock12(time) });
const formatDayLabel = (date: string, today: string): string => {
  const raw = dayName(date, today);
  return raw.charAt(0).toUpperCase() + raw.slice(1);
};
export function formatMealList(meals: readonly MealSlotSummary[]): string {
  const parts = meals.map((meal) => `${meal.label} (${meal.clock})`);
  if (parts.length <= 1) return parts[0] ?? "";
  return parts.length === 2 ? `${parts[0]} and ${parts[1]}` : `${parts.slice(0, -1).join(", ")}, and ${parts.at(-1)}`;
}
export function formatImpactItem(item: RemovedSlotImpact): string {
  if (item.kind === "eaten") {
    return item.dish ? `${item.dayLabel} — ${item.slotLabel}: ${item.dish} (already eaten, stays)`
      : `${item.dayLabel} — ${item.slotLabel} (already eaten, stays)`;
  }
  const label = item.dish ?? "Edited meal";
  if (item.kind === "placed" || item.kind === "edited") {
    const noun = item.kind === "placed" ? "placed dish" : "edited meal";
    return item.staysVisible
      ? `${item.dayLabel} — ${item.slotLabel}: ${label} (${noun}, stays on that day)`
      : `${item.dayLabel} — ${item.slotLabel}: ${label} (hidden until you raise the count)`;
  }
  return item.staysVisible
    ? `${item.dayLabel} — ${item.slotLabel}: ${label} (stays on that day)`
    : `${item.dayLabel} — ${item.slotLabel}: ${label} (hidden, not deleted)`;
}
export function describeMealCountChange(
  store: Store, draftCount: number, today: string, acceptedSelections: readonly AcceptedRecipeSelection[] = [], windowDays = PREVIEW_WINDOW_DAYS,
): MealCountChangeSummary {
  const currentCount = mealCountFor(store.settings, today);
  const nextCount = clampMealsPerDay(draftCount);
  const currentSlots = resolveSlotTimes("rest", store.settings, today);
  const nextSettings = { ...store.settings, mealsPerDay: nextCount };
  const nextSlots = resolveSlotTimes("rest", nextSettings, today);
  const nextFirstClock = nextSlots[0] ? clock12(nextSlots[0].time) : null;
  if (nextCount === currentCount) {
    return {
      currentCount, nextCount, direction: "none", addedMeals: [], removedMeals: [],
      keptTimesShift: false, nextFirstClock, affectedItems: [], hasHiddenOnlyItems: false,
    };
  }
  const currentById = new Map(currentSlots.map((row) => [row.slot, row.time]));
  const nextById = new Map(nextSlots.map((row) => [row.slot, row.time]));
  const direction = nextCount > currentCount ? "increase" : "decrease";
  const addedMeals = direction === "increase"
    ? nextSlots.filter((row) => !currentById.has(row.slot)).map((row) => toSlotSummary(row.slot, row.time)) : [];
  const removedMeals = direction === "decrease"
    ? currentSlots.filter((row) => !nextById.has(row.slot)).map((row) => toSlotSummary(row.slot, row.time)) : [];
  const keptTimesShift = nextSlots.some((row) => {
    const prev = currentById.get(row.slot);
    return prev !== undefined && prev !== row.time;
  });
  if (direction === "increase") {
    return { currentCount, nextCount, direction, addedMeals, removedMeals, keptTimesShift, nextFirstClock, affectedItems: [], hasHiddenOnlyItems: false };
  }
  const projectedStore = acceptedSelections.length ? withAcceptedRecipeSelections(store, acceptedSelections) : store;
  const nextStore: Store = { ...projectedStore, settings: nextSettings };
  const affectedItems: RemovedSlotImpact[] = [];
  for (let offset = 0; offset < windowDays; offset += 1) {
    const date = addDays(today, offset);
    const storedDay = projectedStore.days[date];
    if (!storedDay) continue;
    const dayLabel = formatDayLabel(date, today);
    const beforeById = new Map(resolveDay(projectedStore, date).slots.map((s) => [s.slot, s]));
    const afterById = new Map(resolveDay(nextStore, date).slots.map((s) => [s.slot, s]));
    for (const removed of removedMeals) {
      const slot = removed.slot;
      const beforeSlot = beforeById.get(slot);
      const afterSlot = afterById.get(slot);
      const base = { date, dayLabel, slot, slotLabel: removed.label, staysVisible: afterSlot !== undefined };
      const override = storedDay.itemOverrides?.[slot];
      if (storedDay.eaten?.[slot]) {
        const candidate = afterSlot?.meal?.name ?? beforeSlot?.meal?.name ?? storedDay.consumedSlots?.[slot]?.title ?? override?.title ?? null;
        affectedItems.push({ ...base, kind: "eaten", dish: candidate && !GENERIC_EATEN_NAMES.has(candidate) ? candidate : null });
        continue;
      }
      if (override?.removed) continue;
      if (override && !override.cleared && override.baseMealId?.startsWith("recipe:") && (override.title || override.components.length)) {
        affectedItems.push({ ...base, kind: "placed", dish: beforeSlot?.meal?.name ?? override.title ?? override.components[0]?.name ?? "Placed dish" });
      } else if (override && !override.cleared && override.followPlan && override.time && !override.title) {
        affectedItems.push({ ...base, kind: "time", dish: `Custom time (${clock12(override.time)})` });
      } else if (!override?.cleared && (override?.title || (override?.components.length ?? 0) > 0 || override?.added || storedDay.swaps?.[slot])) {
        const dish = beforeSlot?.meal?.name ?? override?.title
          ?? (override?.components.length ? override.components.map((p) => p.name).join(", ") : null)
          ?? (override?.added ? "Added meal" : "Edited meal");
        affectedItems.push({ ...base, kind: "edited", dish });
      } else if (override && !override.cleared && override.time) {
        affectedItems.push({ ...base, kind: "time", dish: `Custom time (${clock12(override.time)})` });
      } else if (storedDay.notes?.[slot]?.trim()) {
        affectedItems.push({ ...base, kind: "note", dish: "Saved note" });
      }
    }
  }
  return {
    currentCount, nextCount, direction, addedMeals, removedMeals, keptTimesShift, nextFirstClock,
    affectedItems, hasHiddenOnlyItems: affectedItems.some((item) => !item.staysVisible),
  };
}
