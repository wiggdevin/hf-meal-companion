import type { ConsumedRecipeSnapshot, DayType, LoggedFood, Macros, SlotId, SlotOverride, Store } from "@/lib/types";
import { planningSlotTarget, ratiosFor } from "@/lib/resolve";

export type SlotTargetProfile = {
  id: string; rev: number; input_training_weekdays?: number[] | null;
  training_macros?: Macros | null; rest_macros?: Macros | null;
};
export type SlotTargetDayRow = {
  day_type_override?: string | null; item_overrides?: Record<string, SlotOverride> | null;
  eaten_slots?: Record<string, unknown> | null;
} | null;

const isMacros = (v: unknown): v is Macros =>
  Boolean(v && typeof v === "object")
  && (["kcal", "protein", "carbs", "fat"] as const).every((k) => {
    const n = (v as Record<string, unknown>)[k];
    return typeof n === "number" && Number.isFinite(n);
  });

function snapshotOf(v: unknown): ConsumedRecipeSnapshot | undefined {
  if (!v || typeof v !== "object") return undefined;
  const row = v as Record<string, unknown>;
  return typeof row.baseMealId === "string" && Array.isArray(row.components) && row.components.length > 0
    && row.components.every((i) => i && typeof i === "object" && isMacros((i as Record<string, unknown>).macros))
    ? v as ConsumedRecipeSnapshot : undefined;
}

function eatenState(raw: Record<string, unknown> | null | undefined) {
  const eaten: Partial<Record<SlotId, string>> = {};
  const consumedSlots: Partial<Record<SlotId, ConsumedRecipeSnapshot>> = {};
  for (const [slot, mark] of Object.entries(raw ?? {})) {
    const state = mark as { eaten_at?: unknown; consumed?: unknown } | null;
    if (typeof state?.eaten_at !== "string" || !state.eaten_at) continue;
    eaten[slot as SlotId] = state.eaten_at;
    const snap = snapshotOf(state.consumed);
    if (snap) consumedSlots[slot as SlotId] = snap;
  }
  return { eaten, consumedSlots };
}

/** Authoritative slot target minus other fixed/eaten meals and logged entries. */
export function authoritativeSlotTarget(profile: SlotTargetProfile, date: string,
  count: number, slotId: string, row: SlotTargetDayRow, logged: readonly LoggedFood[] = []): Macros | null {
  const overrides = { ...(row?.item_overrides ?? {}) };
  delete overrides[slotId];
  const store = {
    settings: {
      mealsPerDay: count, trainingWeekdays: profile.input_training_weekdays ?? [],
      activeTargetProfile: {
        id: profile.id, revision: profile.rev, training: profile.training_macros, rest: profile.rest_macros,
        inputs: { trainingWeekdays: profile.input_training_weekdays ?? [] },
      },
    },
    days: { [date]: { date, dayTypeOverride: row?.day_type_override as DayType | undefined,
      itemOverrides: overrides, extras: [...logged], ...eatenState(row?.eaten_slots) } },
  } as unknown as Store;
  return planningSlotTarget(store, date, ratiosFor(store, date).dayType, slotId as SlotId) ?? null;
}
