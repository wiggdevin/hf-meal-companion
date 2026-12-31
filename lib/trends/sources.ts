// Readers for trends water log, water goal, and the uncached health and workout windows (null on unreadable).
import { rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import { fetchDaily } from "@/lib/health-client";
import type { DailyHealthRow } from "@/lib/health/contract";
import { localDateOf } from "@/lib/health/daily";
import { nightMinutes } from "@/lib/health/night";
import { fetchSleep, fetchWorkouts } from "@/lib/health/workouts-client";
import { MODALITY_LABELS, withoutManualCopies, workoutMinutes, type Workout } from "@/lib/health/workouts";
import { allRows, getRow } from "@/lib/sync/idb";
import { USER_SETTINGS_KEY } from "@/lib/sync/outbox";
import { waterGoalWeightKg } from "@/lib/today/water-and-weight";
import type { WaterGoalSettings } from "@/lib/water";
import { resolveWaterGoal, waterWeightKg } from "@/lib/water-goal";
import { waterPrefsOfDietPrefs } from "@/lib/water-prefs";
import { isRefusedSession } from "@/lib/training/shared";
import type { DayType, Store } from "@/lib/types";

/** A workout that is over, on the day it began, where it began. `metres` only where a distance is known. */
export type DoneWorkout = { date: string; name: string; minutes: number; metres?: number };
export type WorkoutWindow = { status: "ok"; workouts: DoneWorkout[] } | { status: "off" | "unavailable" };
/** `minutes` by the evening before the morning a night ended. A night without a figure is not in it. */
export type NightWindow = { status: "ok"; minutes: ReadonlyMap<string, number> } | { status: "off" | "unavailable" };
export type HealthWindow = { status: "ok"; rows: DailyHealthRow[] } | { status: "off" | "unavailable" };

export async function readWaterWindow(h: AccountHandle, dates: readonly string[]): Promise<Map<string, number> | null> {
  try {
    const wanted = new Set(dates);
    const out = new Map<string, number>();
    for (const row of await allRows(h, "water_log")) {
      const date = typeof row.local_date === "string" ? row.local_date : null;
      const cups = row.cups == null ? NaN : Number(row.cups);
      if (date && Number.isFinite(cups) && wanted.has(date) && !row.deleted_at) out.set(date, cups);
    }
    return out;
  } catch (e) { rethrowAccountChanged(e); return null; }
}

export async function readWaterGoal(h: AccountHandle): Promise<((date: string, dayType: DayType, store?: Store) => number) | null> {
  try {
    const row = (await getRow(h, "user_settings", USER_SETTINGS_KEY)) as (Record<string, unknown> & WaterGoalSettings) | undefined;
    if (!row) return null;
    const stored: WaterGoalSettings = { water_goal_cups: row.water_goal_cups ?? null, water_goal_cups_training: row.water_goal_cups_training ?? null, water_goal_cups_rest: row.water_goal_cups_rest ?? null };
    const prefs = waterPrefsOfDietPrefs(row.diet_prefs);
    // The weight known on that date, as the cup on Today reads it: a weigh-in comes before the profile.
    return (date, dayType, store) => resolveWaterGoal({ dayType, stored, prefs, weightKg: waterWeightKg(waterGoalWeightKg(date, store?.settings, store?.days), row.weight_kg) }).cups;
  } catch (e) { rethrowAccountChanged(e); return null; }
}

export async function readHealthWindow(h: AccountHandle, from: string, to: string, opts: { fetchImpl?: typeof fetch } = {}): Promise<HealthWindow> {
  const out = await fetchDaily(h, from, to, { cache: false, fetchImpl: opts.fetchImpl });
  return out.disabled ? { status: "off" } : out.response ? { status: "ok", rows: out.response.days } : { status: "unavailable" };
}

export async function readNightWindow(h: AccountHandle, from: string, to: string, opts: { fetchImpl?: typeof fetch } = {}): Promise<NightWindow> {
  try {
    const { value, disabled } = await fetchSleep(h, from, to, { cache: false, fetchImpl: opts.fetchImpl });
    if (value === null) return { status: disabled ? "off" : "unavailable" };
    return { status: "ok", minutes: new Map(value.flatMap((n): [string, number][] => { const m = nightMinutes(n); return m === null ? [] : [[n.date, m]]; })) };
  } catch (e) { rethrowAccountChanged(e); return { status: "unavailable" }; }
}

/** Every finished workout once, the earliest first. The account lists a session from Train as a workout with the id of that session, so one
 *  that this phone still has to send joins as the workout it will become, and only while that id is not listed. One that landed
 *  never joins, whatever correction still waits: not listed then means that it was removed in Body. */
export async function readWorkoutWindow(h: AccountHandle, from: string, to: string, opts: { fetchImpl?: typeof fetch } = {}): Promise<WorkoutWindow> {
  try {
    const { landedWorkout, localTrainingSessions } = await import("@/lib/training/sessions-client");
    const held = await localTrainingSessions(h); // Before the account's list: one that is sent in between is then in both, never in none.
    const listed = await fetchWorkouts(h, from, to, { cache: false, fetchImpl: opts.fetchImpl });
    if (listed.value === null) return { status: listed.disabled ? "off" : "unavailable" };
    const sent = new Set(listed.value.map((w) => w.sessionId));
    const waiting = held.filter((s) => !s.landed && s.session.status === "finished" && !isRefusedSession(s) && !sent.has(s.session.id)).map(({ session }): Workout => {
      const w = landedWorkout(session);
      return { id: session.id, sessionId: session.id, source: "manual", rev: 0, modality: w.modality, title: w.title, start: w.start_time, end: w.end_time, tz: w.tz,
        activeKcal: w.active_kcal, distanceM: w.distance_m, avgHrBpm: null, rpe: w.rpe, notes: w.notes };
    });
    return { status: "ok", workouts: withoutManualCopies([...listed.value, ...waiting]).sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
      .map((w) => ({ date: localDateOf(w.start, w.tz), name: w.title ?? MODALITY_LABELS[w.modality], minutes: workoutMinutes(w), ...(w.distanceM ? { metres: w.distanceM } : {}) }))
      .filter(({ date }) => from <= date && date <= to) };
  } catch (e) { rethrowAccountChanged(e); return { status: "unavailable" }; }
}

export const hasHealthField = (rows: readonly DailyHealthRow[], field: "sleep_minutes" | "active_kcal" | "steps" | "body_mass_kg"): boolean =>
  rows.some((row) => typeof row[field] === "number" && Number.isFinite(row[field]));
