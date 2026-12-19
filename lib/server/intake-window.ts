import type { SupabaseClient } from "@supabase/supabase-js";
import { isCommitSlot } from "@/lib/log/contract";
import { readByDateChunks, readByIdBatches } from "@/lib/server/date-chunks";
import { eatenSlotIds } from "@/lib/server/expenditure-intake";
import { judgePartialItems } from "@/lib/server/log-recipe-coverage";
import {
  abortable, entryMassFields, mapLoggedItemRow, readTargetProfileRows, readUserSettings, sortBySeq, sumMacros, type LoggedItemRow,
} from "@/lib/server/query-helpers";
import { defaultSettings } from "@/lib/store";
import { planDayFields, planDayProjectionSchema } from "@/lib/sync/plan-days-schema";
import { settingsProfileFromRow, type UserSettingsProfileRow } from "@/lib/sync/user-settings";
import { resolveTargets, targetDayType } from "@/lib/targets";
import { settingsWithTargetRevisions, targetRevisionFromProfile } from "@/lib/targets/revision";
import { dayMacroIntake, type DayMacroIntake } from "@/lib/trends/series";
import type { TargetProfile } from "@/lib/api-types";
import type { LoggedFood, Macros, Settings, StoredDay, TargetRevision } from "@/lib/types";

export type ChartIntakeDay = DayMacroIntake & { date: string; target: Macros | null };
export type IntakeDates = { from: string; to: string } | { dates: readonly string[] };
type Row = Record<string, unknown>;
type EntryRow = { id: string; local_date: string; slot: string; log_items: LoggedItemRow[] };
const ENTRY_COLUMNS = "id, local_date, slot, log_items(seq, qty, unit, grams, food_ref_id, snapshot, nutrition_partial)";
const PLAN_COLUMNS = "local_date, day_type_override, floor_day, swaps, slot_notes, item_overrides, eaten_slots, day_complete_at";
function loggedFood(entry: EntryRow, partial: boolean): LoggedFood {
  const items = sortBySeq(entry.log_items).map((item) => mapLoggedItemRow(entry.id, item, ""));
  // Empty entries carry NaN so series.ts treats them as unmeasured, never 0.
  const macros = items.length === 0 ? { kcal: NaN, protein: NaN, carbs: NaN, fat: NaN } : sumMacros(items);
  return {
    ...(isCommitSlot(entry.slot) ? { slot: entry.slot } : {}), id: entry.id, foodId: "meal", name: "",
    qty: 1, ...entryMassFields(items), portionLabel: "", macros, at: "", items,
    ...(partial ? { nutritionPartial: true } : {}),
  };
}
function readSpan<R>(admin: SupabaseClient, table: string, select: string, userId: string, span: IntakeDates, signal: AbortSignal, liveOnly = false) {
  const base = () => { const q = admin.from(table).select(select).eq("user_id", userId); return liveOnly ? q.is("deleted_at", null) : q; };
  const run = async (q: PromiseLike<{ data: unknown; error: unknown }>) => { const { data, error } = await abortable(q, signal); if (error) throw error; return (data ?? []) as R[]; };
  return "dates" in span
    ? readByIdBatches([...span.dates], (batch) => run(base().in("local_date", batch)))
    : readByDateChunks(span.from, span.to, (start, end) => run(base().gte("local_date", start).lte("local_date", end)));
}
function linked(outer: AbortSignal | undefined): AbortController {
  const controller = new AbortController();
  if (outer?.aborted) controller.abort(outer.reason);
  else outer?.addEventListener("abort", () => controller.abort(outer.reason), { once: true });
  return controller;
}
export async function readIntakeWindow(
  admin: SupabaseClient, userId: string, span: IntakeDates, opts: { today: string; signal?: AbortSignal },
): Promise<ChartIntakeDay[]> {
  const through = "dates" in span ? [...span.dates].sort().at(-1) : span.to;
  if (!through) return [];
  const controller = linked(opts.signal);
  const { signal } = controller;
  const stop = <T>(work: Promise<T>) => work.catch((e: unknown) => { controller.abort(e); throw e; });
  signal.throwIfAborted();
  const [entries, plans, rawSettings, profiles] = await Promise.all([
    stop(readSpan<EntryRow>(admin, "log_entries", ENTRY_COLUMNS, userId, span, signal, true)),
    stop(readSpan<Row>(admin, "plan_days", PLAN_COLUMNS, userId, span, signal)),
    stop(readUserSettings<UserSettingsProfileRow>(admin, userId, "*", signal)),
    stop(readTargetProfileRows<TargetProfile>(admin, userId, through, signal)),
  ]);
  const settings: Settings = settingsWithTargetRevisions(
    { ...defaultSettings(), ...settingsProfileFromRow(rawSettings ?? {}) },
    profiles.flatMap((p) => { const r = targetRevisionFromProfile(p); return r ? [r as TargetRevision] : []; }), through);
  signal.throwIfAborted();
  let unchecked = false;
  const judged = await judgePartialItems(admin, entries.flatMap((e) => e.log_items),
    { onError: "mark", userId, signal, onUnchecked: () => { unchecked = true; } });
  signal.throwIfAborted();
  const days = new Map<string, StoredDay>();
  const dayOf = (date: string) => days.get(date) ?? days.set(date, { date }).get(date)!;
  for (const plan of plans) {
    const date = String(plan.local_date).slice(0, 10);
    const parsed = planDayProjectionSchema.safeParse(Object.fromEntries(Object.entries(plan).filter(([k, v]) => k !== "local_date" && v !== null)));
    if (parsed.success) days.set(date, { ...dayOf(date), ...planDayFields(parsed.data) });
  }
  let index = 0;
  for (const entry of entries) {
    let partial = false;
    for (let i = 0; i < entry.log_items.length; i += 1, index += 1) if (judged[index]) partial = true;
    const day = dayOf(String(entry.local_date).slice(0, 10));
    day.extras = [...(day.extras ?? []), loggedFood(entry, partial)];
  }
  const wanted = "dates" in span ? new Set(span.dates) : null;
  return [...days.values()].sort((a, b) => a.date.localeCompare(b.date)).flatMap((day) => {
    if (wanted ? !wanted.has(day.date) : "from" in span && (day.date < span.from || day.date > span.to)) return [];
    const intake = dayMacroIntake(day);
    if (!intake) return [];
    const inProgress = (day.date >= opts.today && !day.dayCompleteAt) || unchecked;
    const target = resolveTargets(targetDayType(day.date, day.dayTypeOverride, settings), settings, day.date)?.macros ?? null;
    const floor = (v: DayMacroIntake[keyof DayMacroIntake]) => ({ ...v, partial: v.partial || inProgress });
    return [{ date: day.date, target, kcal: floor(intake.kcal), protein: floor(intake.protein), carbs: floor(intake.carbs), fat: floor(intake.fat) }];
  });
}
export async function recentRecordedDates(
  admin: SupabaseClient, userId: string, opts: { to: string; from: string; count: number; signal?: AbortSignal },
): Promise<string[]> {
  const controller = linked(opts.signal);
  const { signal } = controller;
  signal.throwIfAborted();
  const fail = (error: unknown): never => { controller.abort(error); throw error; };
  const [logged, plans] = await Promise.all([
    abortable(admin.from("daily_energy").select("local_date").eq("user_id", userId)
      .gte("local_date", opts.from).lte("local_date", opts.to).order("local_date", { ascending: false }).limit(opts.count), signal)
      .then(({ data, error }) => (error ? fail(error) : (data ?? []) as Row[]), fail),
    abortable(admin.from("plan_days").select("local_date, eaten_slots").eq("user_id", userId)
      .gte("local_date", opts.from).lte("local_date", opts.to), signal)
      .then(({ data, error }) => (error ? fail(error) : (data ?? []) as Row[]), fail),
  ]);
  const dates = new Set<string>();
  for (const r of logged) if (typeof r.local_date === "string") dates.add(r.local_date.slice(0, 10));
  for (const r of plans) if (eatenSlotIds(r.eaten_slots).length > 0 && typeof r.local_date === "string") dates.add(r.local_date.slice(0, 10));
  return [...dates].sort().slice(-opts.count);
}
