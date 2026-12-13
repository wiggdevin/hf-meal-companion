/**
 * The planned meals a person ticked eaten, read on the server by the phone's own rules.
 *
 * Ticking a planned meal writes `plan_days.eaten_slots` (with the frozen plate or the eaten recipe),
 * never a log entry, and Today counts it. A reader of `log_entries` alone therefore reports a day
 * with eaten meals as empty (JA-001). What counts, and when a log under the same slot is the record
 * instead, stays in lib/plan/eaten-estimate.ts and lib/trends/series.ts; nothing is estimated here.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { SLOT_LABELS } from "@/lib/meals";
import { EATEN_UNKNOWN_NAME, consumedSnapshot, slotHasOwnLog, storedEatenLines } from "@/lib/plan/eaten-estimate";
import { readByDateChunks } from "@/lib/server/date-chunks";
import { loggedSlots } from "@/lib/server/expenditure-intake";
import type { LoggedEntry } from "@/lib/server/day-context";
import type { EntryDay } from "@/lib/server/log-recipe-coverage";
import { planDayFields, planDayProjectionSchema } from "@/lib/sync/plan-days-schema";
import { MACRO_KEYS, dayMacroIntake, type DayMacroIntake, type MacroKey } from "@/lib/trends/series";
import type { LoggedFood, SlotId, StoredDay } from "@/lib/types";

/** A figure nothing measured is null, never 0. */
export type KnownMacros = Record<MacroKey, number | null>;
type Caveat = { caveat?: "nutrition_unknown" | "nutrition_is_lower_bound" };
const UNKNOWN: KnownMacros = { kcal: null, protein: null, carbs: null, fat: null };
const tidy = (value: number) => Math.round(value * 100) / 100;

export type EatenPlannedMeal = KnownMacros & Caveat & {
  slot: SlotId; source: "planned"; eatenAt: string; name: string;
  items: { name: string; qty: number; unit: string; kcal: number }[];
  /** A log is also filed under this slot. Today counts both: the log can be a side dish. */
  same_slot_log?: true;
};

/** Stored days by date, and the dates whose stored row does not parse. A failed read throws. */
export async function readPlannedDays(
  client: SupabaseClient, userId: string, from: string, to: string,
): Promise<{ days: Map<string, StoredDay>; unreadable: Set<string> }> {
  const rows = await readByDateChunks(from, to, async (start, end) => {
    const { data, error } = await client.from("plan_days").select("local_date, item_overrides, eaten_slots")
      .eq("user_id", userId).gte("local_date", start).lte("local_date", end);
    if (error) throw error;
    return (data ?? []) as Record<string, unknown>[];
  });
  const days = new Map<string, StoredDay>();
  const unreadable = new Set<string>();
  for (const { local_date, item_overrides, eaten_slots } of rows) {
    const date = String(local_date).slice(0, 10);
    const parsed = planDayProjectionSchema.safeParse({ item_overrides, eaten_slots });
    if (parsed.success) days.set(date, { date, ...planDayFields(parsed.data) });
    else unreadable.add(date);
  }
  return { days, unreadable };
}

/** A plate with each figure rounded for reading. A total is summed from the raw figures instead. */
const readable = (meal: EatenPlannedMeal): EatenPlannedMeal => ({ ...meal,
  ...Object.fromEntries(MACRO_KEYS.map((key) => [key, meal[key] === null ? null : tidy(meal[key])])) });

export const eatenPlannedMeals = (day: StoredDay): EatenPlannedMeal[] => rawPlannedMeals(day).map(readable);

/**
 * The eaten planned meals of one day. `day.extras` must hold that day's log entries: a tick that
 * nothing describes is left out when a log under its slot is its record, so it counts once.
 */
function rawPlannedMeals(day: StoredDay): EatenPlannedMeal[] {
  return Object.entries(day.eaten ?? {}).flatMap(([id, eatenAt]): EatenPlannedMeal[] => {
    const slot = id as SlotId;
    const lines = storedEatenLines(day, slot);
    const logged = slotHasOwnLog(day, slot);
    if (!lines) {
      return logged ? [] : [{ slot, source: "planned", eatenAt, name: EATEN_UNKNOWN_NAME, items: [],
        ...UNKNOWN, caveat: "nutrition_unknown" }];
    }
    const sum = (key: MacroKey) => lines.reduce((total, line) => total + line.macros[key], 0);
    return [{ slot, source: "planned", eatenAt,
      name: consumedSnapshot(day, slot)?.title ?? day.itemOverrides?.[slot]?.title
        ?? SLOT_LABELS[slot],
      items: lines.map((line) => ({ name: line.name, qty: line.qty, unit: line.unit, kcal: line.macros.kcal })),
      kcal: sum("kcal"), protein: sum("protein"), carbs: sum("carbs"), fat: sum("fat"),
      ...(logged ? { same_slot_log: true as const } : {}) }];
  });
}

/** An entry with no items has no measured figure; its stored zeros are not a measurement. */
const measurable = (entry: LoggedFood): LoggedFood => entry.items?.length ? entry
  : { ...entry, macros: { kcal: NaN, protein: NaN, carbs: NaN, fat: NaN } };

function known(entry: LoggedFood): { macros: KnownMacros; partial: boolean } {
  const intake = dayMacroIntake({ date: "", extras: [measurable(entry)] })!;
  const value = (key: MacroKey) => { const v = intake[key].value; return v === null ? null : tidy(v); };
  return { macros: { kcal: value("kcal"), protein: value("protein"), carbs: value("carbs"), fat: value("fat") },
    partial: MACRO_KEYS.some((key) => intake[key].partial) };
}

/** A log entry as an agent reads it: every figure measured, or null. */
function loggedMeal({ entry, slot }: LoggedEntry) {
  const { macros, partial } = known(entry);
  const caveat: Caveat = macros.kcal === null ? { caveat: "nutrition_unknown" }
    : partial ? { caveat: "nutrition_is_lower_bound" } : {};
  return { slot, source: "logged" as const, name: entry.name, eatenAt: entry.at, ...macros, ...caveat,
    entry: { ...entry, macros, ...(entry.items ? { items: entry.items.map((item) => ({ ...item,
      macros: known({ ...entry, items: [item] }).macros })) } : {}) } };
}

/** What Today shows as eaten on a date: its log entries and its eaten planned meals, once each. */
export async function eatenDay(client: SupabaseClient, userId: string, date: string, logged: LoggedEntry[]) {
  const { days, unreadable } = await readPlannedDays(client, userId, date, date);
  const day: StoredDay = { ...(days.get(date) ?? { date }), extras: logged.map(({ entry }) => measurable(entry)) };
  const planned = eatenPlannedMeals(day);
  const missing = unreadable.has(date);
  const intake = dayMacroIntake(day);
  return {
    meals: [...logged.map(loggedMeal), ...planned],
    intake: intake && Object.fromEntries(MACRO_KEYS.map((key) => [key, {
      value: intake[key].value === null ? null : tidy(intake[key].value),
      partial: intake[key].partial || missing }])) as DayMacroIntake | null,
    ...(planned.length > 0 ? { totals_exclude_planned_meals: true } : {}),
    ...(missing ? { planned_meals_unreadable: true } : {}),
  };
}

/** The food log's figure for a day, and how many of the day's logged items measured it. */
type LoggedFigure = { value: number | null; measured: number };

/**
 * One window's eaten planned meals, as a function that adds them to a date's logged totals and names
 * the same lower bounds as `dayMacroIntake` does for get_today. Each sum is rounded once. The log's
 * slots are read only for dates that hold an eaten meal.
 */
export async function plannedTotals(client: SupabaseClient, userId: string, from: string, to: string) {
  const { days, unreadable } = await readPlannedDays(client, userId, from, to);
  const eatenDates = [...days.values()].filter((day) => Object.keys(day.eaten ?? {}).length > 0)
    .map((day) => day.date);
  const filed = eatenDates.length > 0 ? await loggedSlots(client, userId, eatenDates) : new Map<string, Set<string>>();
  return (date: string, log: EntryDay | undefined, logged: Record<MacroKey, LoggedFigure>) => {
    const stored = days.get(date);
    const meals = stored ? rawPlannedMeals({ ...stored,
      extras: [...filed.get(date) ?? []].map((slot) => ({ slot }) as LoggedFood) }) : [];
    const described = meals.filter((meal) => meal.kcal !== null);
    const rounded = (parts: (number | null)[]) => {
      const known = parts.filter((part) => part !== null);
      return known.length === 0 ? null : tidy(known.reduce((sum, part) => sum + part, 0));
    };
    const fromPlan = (key: MacroKey) => rounded(described.map((meal) => meal[key]));
    const total = (key: MacroKey) => rounded([logged[key].value, ...described.map((meal) => meal[key])]);
    const totals: KnownMacros = { kcal: total("kcal"), protein: total("protein"), carbs: total("carbs"), fat: total("fat") };
    // Something eaten that day is not fully known, so every sum is a floor; or one logged item has
    // no figure for this macro, so that sum is. An unknown sum stays null and is no bound.
    const incomplete = described.length < meals.length || unreadable.has(date)
      || !!log && (log.partial > 0 || log.unmeasured);
    const floor = (key: MacroKey) => totals[key] !== null
      && (incomplete || logged[key].measured < (log?.items ?? 0));
    return { ...totals,
      ...(floor("kcal") ? { energy_is_lower_bound: true } : {}),
      ...(floor("protein") || floor("carbs") || floor("fat") ? { macros_are_lower_bound: true } : {}),
      ...(meals.length > 0 ? { planned_meals: { count: meals.length, unknown: meals.length - described.length,
        kcal: fromPlan("kcal"), protein: fromPlan("protein"), carbs: fromPlan("carbs"), fat: fromPlan("fat") } } : {}),
      ...(unreadable.has(date) ? { planned_meals_unreadable: true } : {}) };
  };
}
