/** What the coach looks up about a person's days: sleep, recovery, steps, weight and water. A turn reads it only when the question needs it. */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { DailyHealthRow } from "@/lib/health/contract";
import { nightMinutes, nightReach, nightsIn, onlyANap } from "@/lib/health/night";
import type { ManualSleep } from "@/lib/health/workouts";
import { kgToLb } from "@/lib/health/units";
import { addIsoDays } from "@/lib/server/account-day";
import { HttpError } from "@/lib/server/auth";
import { mergedDays } from "@/lib/server/health-daily";
import { isCalendarDate } from "@/lib/server/validate";
import { listManualSleep } from "@/lib/server/workouts";

export const MAX_BODY_DAYS = 31;
const FIELDS = ["sleep_minutes", "nap_minutes", "hrv_ms", "resting_heart_rate", "readiness", "steps", "active_kcal_estimate", "weight", "water_cups"] as const;
/** A ring gives one figure for the whole night, filed on the day the night began: it goes with the morning after. A watch dates its figures itself. */
function heart(day: DailyHealthRow, night: DailyHealthRow | null | undefined, field: "hrv_sdnn" | "resting_heart_rate"): number | null {
  const ofRing = (row: DailyHealthRow) => row.provenance[field]?.kind === "oura";
  return night && ofRing(night) ? night[field] : ofRing(day) ? null : day[field];
}
/** Still being counted today, so today stays out of their averages. */
const RUNNING = new Set<string>(["steps", "active_kcal_estimate", "water_cups"]);
type Field = typeof FIELDS[number];
const spanDays = (from: string, to: string) => (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 + 1;
const hoursText = (minutes: number) => { const all = Math.round(minutes); return `${Math.floor(all / 60)} h ${all % 60} min`; };
/** Hours are written out here, so that the model never divides minutes. */
const said = (field: Field, value: number): [string, string | number] =>
  field === "sleep_minutes" || field === "nap_minutes" ? [field === "nap_minutes" ? "nap" : "sleep", hoursText(value)] : [field, Math.round(value * 10) / 10];

/** The one range rule of the coach's day lookups. */
export function checkDays(from: string, to: string): void {
  const span = isCalendarDate(from) && isCalendarDate(to) ? spanDays(from, to) : 0;
  if (span < 1 || span > MAX_BODY_DAYS) throw new HttpError(400, "bad_range", `Ask for 1 to ${MAX_BODY_DAYS} days, from before to.`);
}
/** The nights of a range by the morning they ended. A nap is never the night. */
export const nightsByMorning = (merged: readonly DailyHealthRow[], typed: readonly ManualSleep[], tz: string, from: string, to: string) =>
  new Map(nightsIn(merged, typed, tz, addIsoDays(from, -1), addIsoDays(to, -1)).map((night) => {
    const slept = nightMinutes(night), nap = onlyANap(night, night.date, tz);
    return [addIsoDays(night.date, 1), { night, slept: nap ? null : slept, nap: nap ? slept : null }] as const;
  }));
export const sleepReach = (from: string, to: string) => nightReach(addIsoDays(from, -1), addIsoDays(to, -1));
export type BodyDays = { days: Record<string, unknown>[]; averages: Record<string, { average: string | number; days: number }>; weight_unit: "kg" | "lb" };

/** Each day of the range that holds something. A night counts for the morning it ended, so last night is in today's row. */
export async function bodyDays(
  client: SupabaseClient, userId: string, { from, to }: { from: string; to: string }, clock: { tz: string; today: string },
): Promise<BodyDays> {
  checkDays(from, to);
  const reach = sleepReach(from, to);
  const [merged, typed, water, settings] = await Promise.all([
    mergedDays(client, userId, reach.from, reach.to), listManualSleep(client, userId, reach.from, reach.to),
    client.from("water_log").select("local_date, cups").eq("user_id", userId).gte("local_date", from).lte("local_date", to),
    client.from("user_settings").select("weight_unit").eq("user_id", userId).maybeSingle(),
  ]);
  const failed = water.error ?? settings.error;
  if (failed) throw failed;
  const unit = (settings.data as { weight_unit?: string } | null)?.weight_unit === "kg" ? "kg" : "lb";
  const nights = nightsByMorning(merged, typed, clock.tz, from, to);
  const cups = new Map(((water.data ?? []) as { local_date: string; cups: number | string }[]).map((w) => [w.local_date, Number(w.cups)]));
  const seen = new Map<Field, number[]>();
  const days = merged.filter((d) => d.local_date >= from && d.local_date <= to).flatMap((day) => {
    const date = day.local_date, held = nights.get(date), night = held?.night, weight = day.body_mass_kg;
    const values: Record<Field, number | null | undefined> = {
      sleep_minutes: held?.slept, nap_minutes: held?.nap, hrv_ms: heart(day, night?.body, "hrv_sdnn"),
      resting_heart_rate: heart(day, night?.body, "resting_heart_rate"), readiness: day.readiness_score, steps: day.steps, active_kcal_estimate: day.active_kcal,
      weight: weight !== null && unit === "lb" ? kgToLb(weight) : weight, water_cups: cups.get(date),
    };
    const figures = FIELDS.flatMap((f) => { const v = values[f]; return typeof v === "number" && Number.isFinite(v) ? [[f, v] as const] : []; });
    for (const [f, v] of figures) if (date !== clock.today || !RUNNING.has(f)) seen.set(f, [...(seen.get(f) ?? []), v]);
    return figures.length ? [{ date, ...(date === clock.today ? { so_far: true } : {}), ...Object.fromEntries(figures.map(([f, v]) => said(f, v))) }] : [];
  });
  const averages = Object.fromEntries([...seen].map(([f, all]) => {
    const [name, average] = said(f, all.reduce((sum, v) => sum + v, 0) / all.length);
    return [name, { average, days: all.length }];
  }));
  return { days, averages, weight_unit: unit };
}
