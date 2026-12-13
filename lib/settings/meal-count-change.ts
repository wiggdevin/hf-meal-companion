/**
 * Pure preview of what changing `Settings.mealsPerDay` does, derived directly from the real
 * schedule and day resolvers (`lib/plan.ts`, `lib/resolve.ts`, `lib/recipes/accepted-overlay.ts`).
 *
 * No I/O, no storage reads/writes, no calorie or macro claims.
 */

import { SLOT_LABELS } from "@/lib/meals";
import { mealCountFor, resolveSlotTimes } from "@/lib/plan";
import {
  EATEN_ESTIMATE_NAME, EATEN_LOGGED_NAME, EATEN_UNKNOWN_NAME,
} from "@/lib/plan/eaten-estimate";
import { withAcceptedRecipeSelections } from "@/lib/recipes/accepted-overlay";
import { addDays, clock12, dayName } from "@/lib/recipes-hub/put-in-meal";
import { resolveDay } from "@/lib/resolve";
import type { AcceptedRecipeSelection } from "@/lib/shopping/preview-contract";
import type { SlotId, Store } from "@/lib/types";

export const MIN_MEALS_PER_DAY = 2;
export const MAX_MEALS_PER_DAY = 6;
/** Today plus the next six calendar days (seven days total, matching PutInMeal). */
export const PREVIEW_WINDOW_DAYS = 7;

const GENERIC_EATEN_NAMES = new Set([
  EATEN_ESTIMATE_NAME,
  EATEN_LOGGED_NAME,
  EATEN_UNKNOWN_NAME,
]);

export type MealSlotSummary = {
  slot: SlotId;
  label: string;
  time: string;
  clock: string;
};

export type RemovedSlotImpact = {
  date: string;
  dayLabel: string;
  slot: SlotId;
  slotLabel: string;
  kind: "placed" | "edited" | "eaten" | "time" | "note";
  dish: string | null;
  /** From `resolveDay` under the draft count: true when the slot remains visible on that date. */
  staysVisible: boolean;
};

export type MealCountChangeSummary = {
  currentCount: number;
  nextCount: number;
  direction: "increase" | "decrease" | "none";
  addedMeals: MealSlotSummary[];
  removedMeals: MealSlotSummary[];
  keptTimesShift: boolean;
  nextFirstClock: string | null;
  affectedItems: RemovedSlotImpact[];
  hasHiddenOnlyItems: boolean;
};

export function clampMealsPerDay(value: number): number {
  return Math.min(MAX_MEALS_PER_DAY, Math.max(MIN_MEALS_PER_DAY, Math.round(value)));
}

/** The inclusive [start, end] date range covering today and the next six days. */
export function previewDateRange(today: string): { start: string; end: string } {
  return { start: today, end: addDays(today, PREVIEW_WINDOW_DAYS - 1) };
}

function toSlotSummary(slot: SlotId, time: string): MealSlotSummary {
  return { slot, label: SLOT_LABELS[slot], time, clock: clock12(time) };
}

function formatDayLabel(date: string, today: string): string {
  const raw = dayName(date, today);
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

/** Format meals with their clock times as plain English ("Meal 4 (4:30 pm) and Meal 5 (7:30 pm)"). */
export function formatMealList(meals: readonly MealSlotSummary[]): string {
  const parts = meals.map((meal) => `${meal.label} (${meal.clock})`);
  if (parts.length <= 1) return parts[0] ?? "";
  if (parts.length === 2) return `${parts[0]} and ${parts[1]}`;
  return `${parts.slice(0, -1).join(", ")}, and ${parts.at(-1)}`;
}

/** Format one affected slot line truthfully from its resolver-backed state. */
export function formatImpactItem(item: RemovedSlotImpact): string {
  if (item.kind === "eaten") {
    return item.dish
      ? `${item.dayLabel} — ${item.slotLabel}: ${item.dish} (already eaten, stays)`
      : `${item.dayLabel} — ${item.slotLabel} (already eaten, stays)`;
  }
  const label = item.dish ?? "Edited meal";
  if (item.kind === "placed") {
    return item.staysVisible
      ? `${item.dayLabel} — ${item.slotLabel}: ${label} (placed dish, stays on that day)`
      : `${item.dayLabel} — ${item.slotLabel}: ${label} (hidden until you raise the count)`;
  }
  if (item.kind === "edited") {
    return item.staysVisible
      ? `${item.dayLabel} — ${item.slotLabel}: ${label} (edited meal, stays on that day)`
      : `${item.dayLabel} — ${item.slotLabel}: ${label} (hidden until you raise the count)`;
  }
  return item.staysVisible
    ? `${item.dayLabel} — ${item.slotLabel}: ${label} (stays on that day)`
    : `${item.dayLabel} — ${item.slotLabel}: ${label} (hidden, not deleted)`;
}

/**
 * Compute what changing `mealsPerDay` from its current effective count to `draftCount` does,
 * running `resolveSlotTimes`, `withAcceptedRecipeSelections`, and `resolveDay` across the next
 * seven days (today through today + 6).
 */
export function describeMealCountChange(
  store: Store,
  draftCount: number,
  today: string,
  acceptedSelections: readonly AcceptedRecipeSelection[] = [],
): MealCountChangeSummary {
  const currentCount = mealCountFor(store.settings, today);
  const nextCount = clampMealsPerDay(draftCount);

  const currentSlots = resolveSlotTimes("rest", store.settings, today);
  const nextSettings = { ...store.settings, mealsPerDay: nextCount };
  const nextSlots = resolveSlotTimes("rest", nextSettings, today);

  if (nextCount === currentCount) {
    return {
      currentCount,
      nextCount,
      direction: "none",
      addedMeals: [],
      removedMeals: [],
      keptTimesShift: false,
      nextFirstClock: nextSlots[0] ? clock12(nextSlots[0].time) : null,
      affectedItems: [],
      hasHiddenOnlyItems: false,
    };
  }

  const currentById = new Map(currentSlots.map((row) => [row.slot, row.time]));
  const nextById = new Map(nextSlots.map((row) => [row.slot, row.time]));

  const direction = nextCount > currentCount ? "increase" : "decrease";
  const addedMeals = direction === "increase"
    ? nextSlots.filter((row) => !currentById.has(row.slot)).map((row) => toSlotSummary(row.slot, row.time))
    : [];
  const removedMeals = direction === "decrease"
    ? currentSlots.filter((row) => !nextById.has(row.slot)).map((row) => toSlotSummary(row.slot, row.time))
    : [];

  const keptTimesShift = nextSlots.some((row) => {
    const previous = currentById.get(row.slot);
    return previous !== undefined && previous !== row.time;
  });
  const nextFirstClock = nextSlots[0] ? clock12(nextSlots[0].time) : null;

  if (direction === "increase") {
    return {
      currentCount,
      nextCount,
      direction,
      addedMeals,
      removedMeals,
      keptTimesShift,
      nextFirstClock,
      affectedItems: [],
      hasHiddenOnlyItems: false,
    };
  }

  const projectedStore = acceptedSelections.length > 0
    ? withAcceptedRecipeSelections(store, acceptedSelections)
    : store;
  const nextStore: Store = {
    ...projectedStore,
    settings: nextSettings,
  };

  const affectedItems: RemovedSlotImpact[] = [];
  for (let offset = 0; offset < PREVIEW_WINDOW_DAYS; offset += 1) {
    const date = addDays(today, offset);
    const dayLabel = formatDayLabel(date, today);
    const storedDay = projectedStore.days[date];
    if (!storedDay) continue;

    const beforeDay = resolveDay(projectedStore, date);
    const afterDay = resolveDay(nextStore, date);
    const beforeById = new Map(beforeDay.slots.map((slot) => [slot.slot, slot]));
    const afterById = new Map(afterDay.slots.map((slot) => [slot.slot, slot]));

    for (const removed of removedMeals) {
      const slotId = removed.slot;
      const beforeSlot = beforeById.get(slotId);
      const afterSlot = afterById.get(slotId);
      const staysVisible = afterSlot !== undefined;
      const override = storedDay.itemOverrides?.[slotId];
      const eaten = Boolean(storedDay.eaten?.[slotId]);
      const swap = storedDay.swaps?.[slotId];
      const note = storedDay.notes?.[slotId]?.trim() || null;

      if (eaten) {
        const candidateName = afterSlot?.meal?.name
          ?? beforeSlot?.meal?.name
          ?? storedDay.consumedSlots?.[slotId]?.title
          ?? override?.title
          ?? null;
        const dish = candidateName && !GENERIC_EATEN_NAMES.has(candidateName) ? candidateName : null;
        affectedItems.push({
          date,
          dayLabel,
          slot: slotId,
          slotLabel: removed.label,
          kind: "eaten",
          dish,
          staysVisible,
        });
        continue;
      }

      if (override?.removed) continue;

      if (
        override
        && !override.cleared
        && override.baseMealId?.startsWith("recipe:")
        && (override.title || override.components.length > 0)
      ) {
        const dish = beforeSlot?.meal?.name ?? override.title ?? override.components[0]?.name ?? "Placed dish";
        affectedItems.push({
          date,
          dayLabel,
          slot: slotId,
          slotLabel: removed.label,
          kind: "placed",
          dish,
          staysVisible,
        });
        continue;
      }

      if (override && !override.cleared && override.followPlan && override.time && !override.title) {
        affectedItems.push({
          date,
          dayLabel,
          slot: slotId,
          slotLabel: removed.label,
          kind: "time",
          dish: `Custom time (${clock12(override.time)})`,
          staysVisible,
        });
        continue;
      }

      if (
        !override?.cleared
        && (override?.title || (override?.components.length ?? 0) > 0 || override?.added || swap)
      ) {
        const componentNames = override?.components.length
          ? override.components.map((part) => part.name).join(", ")
          : null;
        const dish = beforeSlot?.meal?.name
          ?? override?.title
          ?? componentNames
          ?? (override?.added ? "Added meal" : "Edited meal");
        affectedItems.push({
          date,
          dayLabel,
          slot: slotId,
          slotLabel: removed.label,
          kind: "edited",
          dish,
          staysVisible,
        });
        continue;
      }

      if (override && !override.cleared && override.time) {
        affectedItems.push({
          date,
          dayLabel,
          slot: slotId,
          slotLabel: removed.label,
          kind: "time",
          dish: `Custom time (${clock12(override.time)})`,
          staysVisible,
        });
        continue;
      }

      if (note) {
        affectedItems.push({
          date,
          dayLabel,
          slot: slotId,
          slotLabel: removed.label,
          kind: "note",
          dish: "Saved note",
          staysVisible,
        });
      }
    }
  }

  return {
    currentCount,
    nextCount,
    direction,
    addedMeals,
    removedMeals,
    keptTimesShift,
    nextFirstClock,
    affectedItems,
    hasHiddenOnlyItems: affectedItems.some((item) => !item.staysVisible),
  };
}
