import type { SupabaseClient } from "@supabase/supabase-js";
import { SLOT_LABELS } from "@/lib/meals";
import { EATEN_UNKNOWN_NAME, consumedSnapshot, slotHasOwnLog, storedEatenLines } from "@/lib/plan/eaten-estimate";
import { loggedSlots } from "@/lib/server/expenditure-intake";
import type { LoggedEntry } from "@/lib/server/day-context";
import type { EntryDay } from "@/lib/server/log-recipe-coverage";
import { readPlanDaysRange } from "@/lib/server/query-helpers";
import { planDayFields, planDayProjectionSchema } from "@/lib/sync/plan-days-schema";
import { MACRO_KEYS, dayMacroIntake, type DayMacroIntake, type MacroKey } from "@/lib/trends/series";
import type { LoggedFood, SlotId, StoredDay } from "@/lib/types";

export type KnownMacros = Record<MacroKey, number | null>;
type Caveat = { caveat?: "nutrition_unknown" | "nutrition_is_lower_bound" };
export type EatenPlannedMeal = KnownMacros & Caveat & {
  slot: SlotId; source: "planned"; eatenAt: string; name: string;
  items: { name: string; qty: number; unit: string; kcal: number }[]; same_slot_log?: true;
};
const UNKNOWN: KnownMacros = { kcal: null, protein: null, carbs: null, fat: null };
const tidy = (v: number) => Math.round(v * 100) / 100;
const roundMacros = (m: KnownMacros): KnownMacros =>
  Object.fromEntries(MACRO_KEYS.map((k) => [k, m[k] === null ? null : tidy(m[k]!)])) as KnownMacros;
export async function readPlannedDays(client: SupabaseClient, userId: string, from: string, to: string) {
  const rows = await readPlanDaysRange(client, userId, from, to, "local_date, item_overrides, eaten_slots");
  const days = new Map<string, StoredDay>(); const unreadable = new Set<string>();
  for (const { local_date, item_overrides, eaten_slots } of rows) {
    const date = String(local_date).slice(0, 10);
    const parsed = planDayProjectionSchema.safeParse({ item_overrides, eaten_slots });
    if (parsed.success) days.set(date, { date, ...planDayFields(parsed.data) }); else unreadable.add(date);
  }
  return { days, unreadable };
}
function rawPlannedMeals(day: StoredDay): EatenPlannedMeal[] {
  return Object.entries(day.eaten ?? {}).flatMap(([id, eatenAt]): EatenPlannedMeal[] => {
    const slot = id as SlotId; const lines = storedEatenLines(day, slot); const logged = slotHasOwnLog(day, slot);
    if (!lines) return logged ? [] : [{ slot, source: "planned", eatenAt, name: EATEN_UNKNOWN_NAME, items: [], ...UNKNOWN, caveat: "nutrition_unknown" }];
    const sum = (k: MacroKey) => lines.reduce((t, l) => t + l.macros[k], 0);
    return [{ slot, source: "planned", eatenAt, name: consumedSnapshot(day, slot)?.title ?? day.itemOverrides?.[slot]?.title ?? SLOT_LABELS[slot],
      items: lines.map((l) => ({ name: l.name, qty: l.qty, unit: l.unit, kcal: l.macros.kcal })),
      kcal: sum("kcal"), protein: sum("protein"), carbs: sum("carbs"), fat: sum("fat"), ...(logged ? { same_slot_log: true as const } : {}) }];
  });
}
export const eatenPlannedMeals = (day: StoredDay): EatenPlannedMeal[] => rawPlannedMeals(day).map((m) => ({ ...m, ...roundMacros(m) }));
const measurable = (e: LoggedFood): LoggedFood => e.items?.length ? e : { ...e, macros: { kcal: NaN, protein: NaN, carbs: NaN, fat: NaN } };
function known(entry: LoggedFood): { macros: KnownMacros; partial: boolean } {
  const intake = dayMacroIntake({ date: "", extras: [measurable(entry)] })!;
  const v = (k: MacroKey) => (intake[k].value === null ? null : tidy(intake[k].value!));
  return { macros: { kcal: v("kcal"), protein: v("protein"), carbs: v("carbs"), fat: v("fat") }, partial: MACRO_KEYS.some((k) => intake[k].partial) };
}
function loggedMeal({ entry, slot }: LoggedEntry) {
  const { macros, partial } = known(entry);
  const caveat: Caveat = macros.kcal === null ? { caveat: "nutrition_unknown" } : partial ? { caveat: "nutrition_is_lower_bound" } : {};
  return { slot, source: "logged" as const, name: entry.name, eatenAt: entry.at, ...macros, ...caveat,
    entry: { ...entry, macros, ...(entry.items ? { items: entry.items.map((item) => ({ ...item, macros: known({ ...entry, items: [item] }).macros })) } : {}) } };
}
export async function eatenDay(client: SupabaseClient, userId: string, date: string, logged: LoggedEntry[]) {
  const { days, unreadable } = await readPlannedDays(client, userId, date, date);
  const day: StoredDay = { ...(days.get(date) ?? { date }), extras: logged.map(({ entry }) => measurable(entry)) };
  const planned = eatenPlannedMeals(day); const missing = unreadable.has(date); const intake = dayMacroIntake(day);
  return {
    meals: [...logged.map(loggedMeal), ...planned],
    intake: intake && Object.fromEntries(MACRO_KEYS.map((k) => [k, { value: intake[k].value === null ? null : tidy(intake[k].value!), partial: intake[k].partial || missing }])) as DayMacroIntake | null,
    ...(planned.length > 0 ? { totals_exclude_planned_meals: true } : {}), ...(missing ? { planned_meals_unreadable: true } : {}),
  };
}
export async function plannedTotals(client: SupabaseClient, userId: string, from: string, to: string) {
  const { days, unreadable } = await readPlannedDays(client, userId, from, to);
  const eatenDates = [...days.values()].filter((d) => Object.keys(d.eaten ?? {}).length > 0).map((d) => d.date);
  const filed = eatenDates.length > 0 ? await loggedSlots(client, userId, eatenDates) : new Map<string, Set<string>>();
  return (date: string, log: EntryDay | undefined, logged: Record<MacroKey, { value: number | null; measured: number }>) => {
    const stored = days.get(date);
    const meals = stored ? rawPlannedMeals({ ...stored, extras: [...(filed.get(date) ?? [])].map((slot) => ({ slot }) as LoggedFood) }) : [];
    const described = meals.filter((m) => m.kcal !== null);
    const sum = (parts: (number | null)[]) => { const k = parts.filter((p): p is number => p !== null); return k.length ? tidy(k.reduce((a, b) => a + b, 0)) : null; };
    const fromPlan = (k: MacroKey) => sum(described.map((m) => m[k]));
    const totals: KnownMacros = Object.fromEntries(MACRO_KEYS.map((k) => [k, sum([logged[k].value, ...described.map((m) => m[k])])])) as KnownMacros;
    const incomplete = described.length < meals.length || unreadable.has(date) || !!log && (log.partial > 0 || log.unmeasured);
    const floor = (k: MacroKey) => totals[k] !== null && (incomplete || logged[k].measured < (log?.items ?? 0));
    return {
      ...totals, ...(floor("kcal") ? { energy_is_lower_bound: true } : {}),
      ...(floor("protein") || floor("carbs") || floor("fat") ? { macros_are_lower_bound: true } : {}),
      ...(meals.length > 0 ? { planned_meals: { count: meals.length, unknown: meals.length - described.length,
        kcal: fromPlan("kcal"), protein: fromPlan("protein"), carbs: fromPlan("carbs"), fat: fromPlan("fat") } } : {}),
      ...(unreadable.has(date) ? { planned_meals_unreadable: true } : {}),
    };
  };
}
