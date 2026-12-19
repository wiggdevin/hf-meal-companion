/** Best-effort stamping of unstamped log_entries.occasion from the slot clock on each entry's own date. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { entryOccasion, type MealSchedule } from "@/lib/meals/schedule";
import { errMsg, queryData, queryRows } from "@/lib/server/log-shared";
import { fetchByKeyChunks } from "@/lib/server/paged-read";
import { activeProfile } from "@/lib/server/targets";

type EntryRow = { id: string; slot: string; local_date: string; eaten_at: string | null; tz: string | null;
  occasion: string | null; occasion_source: string | null; deleted_at: string | null };
type ScheduleSettings = Omit<MealSchedule, "trainingKcal">;
export type OccasionScope = { ids: readonly string[] }; // Entries just written, by id only.

async function readScheduleSettings(client: SupabaseClient, userId: string): Promise<ScheduleSettings> {
  const row = (await queryData<{ slot_times?: unknown; shift_minutes?: unknown; meals_per_day?: unknown } | null>(
    client.from("user_settings").select("slot_times,shift_minutes,meals_per_day").eq("user_id", userId).maybeSingle())) ?? {};
  const slotTimes = row.slot_times && typeof row.slot_times === "object"
    ? Object.fromEntries(Object.entries(row.slot_times as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === "string")) : {};
  const [m, shift] = [row.meals_per_day, row.shift_minutes];
  return { slotTimes, shiftMinutes: typeof shift === "number" && Number.isFinite(shift) ? shift : 0,
    mealsPerDay: typeof m === "number" && Number.isInteger(m) && m >= 2 && m <= 6 ? m : null };
}
/** Use the target revision in force on `date` so past entries keep that day's meal count. */
async function scheduleFor(client: SupabaseClient, userId: string, settings: ScheduleSettings, date?: string): Promise<MealSchedule> {
  if (settings.mealsPerDay !== null) return { ...settings, trainingKcal: null };
  const revision = await activeProfile(client, userId, ...(date ? [date] : []));
  const kcal = (revision as { training_macros?: { kcal?: unknown } } | null)?.training_macros?.kcal;
  return { ...settings, trainingKcal: typeof kcal === "number" && Number.isFinite(kcal) ? kcal : null };
}
export const readMealSchedule = async (client: SupabaseClient, userId: string, date?: string): Promise<MealSchedule> =>
  scheduleFor(client, userId, await readScheduleSettings(client, userId), date);
const timeOf = (overrides: Record<string, unknown> | undefined, slot: string) => {
  const row = overrides?.[slot];
  return row && typeof row === "object" && typeof (row as { time?: unknown }).time === "string" ? (row as { time: string }).time : null;
};
/** Stamp unstamped entries in scope; returns how many rows were actually written. */
export async function stampLogOccasions(client: SupabaseClient, userId: string, scope: OccasionScope): Promise<number> {
  const raw = await fetchByKeyChunks<string, EntryRow>([...new Set(scope.ids.map((id) => id.toLowerCase()))], (batch) =>
    client.from("log_entries").select("id,slot,local_date,eaten_at,tz,occasion,occasion_source,deleted_at")
      .eq("user_id", userId).in("id", batch), 100);
  const entries = raw.filter((r) => r.deleted_at === null && r.occasion_source === null && r.occasion === null);
  if (!entries.length) return 0;
  const dates = [...new Set(entries.map((r) => r.local_date))].sort();
  const [settings, overrideRows] = await Promise.all([
    readScheduleSettings(client, userId),
    queryRows<{ local_date: string; item_overrides: unknown }>(
      client.from("plan_days").select("local_date,item_overrides").eq("user_id", userId).in("local_date", dates)),
  ]);
  const times = new Map(overrideRows.map((r) => [r.local_date, (r.item_overrides ?? {}) as Record<string, unknown>]));
  const schedules = new Map<string, MealSchedule>();
  for (const date of dates) schedules.set(date, await scheduleFor(client, userId, settings, date));
  let written = 0;
  for (const entry of entries) {
    const next = entryOccasion({ slot: entry.slot, dayTime: timeOf(times.get(entry.local_date), entry.slot),
      eatenAt: entry.eaten_at, tz: entry.tz }, schedules.get(entry.local_date)!);
    // Guard on every input and null stamp so concurrent moves/deletes/edits become a no-op.
    const update = client.from("log_entries").update({ occasion: next.occasion, occasion_source: next.source })
      .eq("user_id", userId).eq("id", entry.id).eq("slot", entry.slot).eq("local_date", entry.local_date).is("deleted_at", null);
    const timed = entry.eaten_at === null ? update.is("eaten_at", null) : update.eq("eaten_at", entry.eaten_at);
    const zoned = entry.tz === null ? timed.is("tz", null) : timed.eq("tz", entry.tz);
    written += (await queryRows<{ id: string }>(zoned.is("occasion_source", null).is("occasion", null).select("id"))).length;
  }
  return written;
}
export async function stampLogOccasionsSafely(client: SupabaseClient, userId: string, scope: OccasionScope): Promise<void> {
  try { await stampLogOccasions(client, userId, scope); }
  catch (error) { console.error("log occasion stamp failed", { error: errMsg(error) }); }
}
