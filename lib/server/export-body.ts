import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { DailyHealthRow } from "@/lib/health/contract";
import { localDateOf } from "@/lib/health/daily";
import { addIsoDays } from "@/lib/server/account-day";
import { HttpError } from "@/lib/server/auth";
import { mergedDays } from "@/lib/server/health-daily";
import { numOrNull, readUserSettings, rowValues } from "@/lib/server/query-helpers";
import { isCalendarDate } from "@/lib/server/validate";
import type { ExportJson, ExportOpts } from "@/lib/server/export";

export type BodyProfileExportRow = {
  height_cm: number | null; birth_year: number | null; sex: string | null;
  body_fat_pct: number | null; body_fat_source: string | null; body_fat_measured_on: string | null;
};
export const BODY_PROFILE_COLUMNS = ["height_cm", "birth_year", "sex", "body_fat_pct", "body_fat_source", "body_fat_measured_on"];
export const bodyProfileRowValues = (row: BodyProfileExportRow) => rowValues(BODY_PROFILE_COLUMNS, row);
export const toBodyProfileRow = (row: Record<string, unknown>): BodyProfileExportRow => {
  const t = (v: unknown) => (typeof v === "string" ? v : null);
  return { height_cm: numOrNull(row.height_cm), birth_year: numOrNull(row.birth_year), sex: t(row.sex),
    body_fat_pct: numOrNull(row.body_fat_pct), body_fat_source: t(row.body_fat_source), body_fat_measured_on: t(row.body_fat_measured_on) };
};
export async function streamBodyProfile(client: SupabaseClient, userId: string, opts: ExportOpts): Promise<ExportJson<BodyProfileExportRow>> {
  void opts;
  const row = await readUserSettings<Record<string, unknown>>(client, userId, BODY_PROFILE_COLUMNS.join(", "));
  return { rows: row ? [toBodyProfileRow(row)] : [], notices: [], next_cursor: null };
}
export type BodyDataExportRow = {
  local_date: string; steps: number | null; active_kcal: number | null; sleep_minutes: number | null;
  body_mass_kg: number | null; resting_heart_rate: number | null; hrv_sdnn: number | null; readiness_score: number | null;
};
export const BODY_DATA_COLUMNS = ["local_date", "steps", "active_kcal", "sleep_minutes", "body_mass_kg", "resting_heart_rate", "hrv_sdnn", "readiness_score"];
export const toBodyDataRow = (d: DailyHealthRow): BodyDataExportRow => ({
  local_date: d.local_date, steps: d.steps, active_kcal: d.active_kcal, sleep_minutes: d.sleep_minutes,
  body_mass_kg: d.body_mass_kg, resting_heart_rate: d.resting_heart_rate, hrv_sdnn: d.hrv_sdnn, readiness_score: d.readiness_score });
export const bodyDataRowValues = (row: BodyDataExportRow) => rowValues(BODY_DATA_COLUMNS, row);
const observed = (row: BodyDataExportRow) => BODY_DATA_COLUMNS.some((c) => c !== "local_date" && (row as unknown as Record<string, unknown>)[c] !== null);
async function sampleSpan(client: SupabaseClient, userId: string) {
  const edge = async (ascending: boolean) => {
    const { data, error } = await client.from("health_samples").select("start_time").eq("user_id", userId).order("start_time", { ascending }).limit(1);
    if (error) throw error;
    const r = ((data ?? []) as { start_time: string }[])[0];
    return r ? localDateOf(r.start_time, "UTC") : null;
  };
  const [earliest, latest] = await Promise.all([edge(true), edge(false)]);
  return earliest && latest ? { earliest: addIsoDays(earliest, -1), latest: addIsoDays(latest, 1) } : null;
}
export async function streamBodyData(client: SupabaseClient, userId: string, opts: ExportOpts): Promise<ExportJson<BodyDataExportRow>> {
  if (opts.cursor && !isCalendarDate(opts.cursor)) throw new HttpError(400, "bad_request", "malformed cursor");
  const span = await sampleSpan(client, userId);
  if (!span) return { rows: [], notices: [], next_cursor: null };
  const from = opts.from && opts.from > span.earliest ? opts.from : span.earliest;
  const to = opts.to && opts.to < span.latest ? opts.to : span.latest;
  const afterCursor = opts.cursor ? addIsoDays(opts.cursor, 1) : from;
  const firstDay = afterCursor > from ? afterCursor : from;
  if (firstDay > to) return { rows: [], notices: [], next_cursor: null };
  const step = Math.max(1, Math.min(opts.limit, 31));
  const rows: BodyDataExportRow[] = [];
  for (let day = firstDay; day <= to && rows.length < opts.limit; ) {
    const end = addIsoDays(day, step - 1) < to ? addIsoDays(day, step - 1) : to;
    for (const mergedDay of await mergedDays(client, userId, day, end)) {
      const row = toBodyDataRow(mergedDay);
      if (observed(row)) rows.push(row);
      if (rows.length === opts.limit) break;
    }
    day = addIsoDays(end, 1);
  }
  const last = rows.at(-1);
  return { rows, notices: [], next_cursor: rows.length === opts.limit && last && last.local_date < to ? last.local_date : null };
}
