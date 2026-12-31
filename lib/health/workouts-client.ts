// Client for workouts and manual sleep (offline cached reads, direct server writes).
import type { AccountHandle } from "@/lib/device/account";
import { addDays } from "@/lib/recipes-hub/put-in-meal";
import { todayIso } from "@/lib/settings/date";
import { cachedRead, sendJson, type CachedRead } from "@/lib/health/cached-read";
import type { ManualSleep, SleepCreate, SleepNight, SleepPatch, Workout, WorkoutCreate, WorkoutPatch } from "@/lib/health/workouts";

export const WORKOUTS_CACHE_NAME = "health_workouts";
const SLEEP_CACHE_NAME = "health_sleep";
/** A week that ended on another day is kept apart, so looking back never costs today its offline copy. */
const PAST_SLEEP_CACHE_NAME = "health_sleep_past";
/** Part of the key of every stored answer that rests on which night is last night. Raise it when lib/health/night.ts changes its answer: an old copy is then never shown offline. */
export const NIGHT_RULE = "n9";
type FetchOpts = { fetchImpl?: typeof fetch };

/** `cache: false` leaves the stored week alone: there is one copy, and it is of the week that Body shows. */
export async function fetchWorkouts(h: AccountHandle, from: string, to: string, opts: FetchOpts & { cache?: boolean } = {}): Promise<CachedRead<Workout[]>> {
  const read = await cachedRead<{ workouts: Workout[] }>(h, WORKOUTS_CACHE_NAME, `${from}..${to}`, `/api/health/workouts?from=${from}&to=${to}`, opts);
  return { ...read, value: read.value?.workouts ?? null };
}
export async function logWorkout(h: AccountHandle, body: WorkoutCreate, opts: FetchOpts = {}): Promise<Workout> {
  return ((await sendJson<{ workout: Workout }>(h, "/api/health/workouts", "POST", body, opts)) as { workout: Workout }).workout;
}
export async function editWorkout(h: AccountHandle, id: string, patch: WorkoutPatch, opts: FetchOpts = {}): Promise<Workout> {
  return ((await sendJson<{ workout: Workout }>(h, `/api/health/workouts/${encodeURIComponent(id)}`, "PATCH", patch, opts)) as { workout: Workout }).workout;
}
export async function deleteWorkout(h: AccountHandle, id: string, rev: number | null, opts: FetchOpts = {}): Promise<void> {
  await sendJson<null>(h, `/api/health/workouts/${encodeURIComponent(id)}${rev === null ? "" : `?rev=${rev}`}`, "DELETE", undefined, opts);
}
/** `cache: false` leaves the stored weeks alone, for a range that is not kept for offline. */
export async function fetchSleep(h: AccountHandle, from: string, to: string, opts: FetchOpts & { cache?: boolean } = {}, cacheName = SLEEP_CACHE_NAME): Promise<CachedRead<SleepNight[]>> {
  const tz = encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
  const read = await cachedRead<{ nights: SleepNight[] }>(h, cacheName, `${NIGHT_RULE}|${from}..${to}|${tz}`, `/api/health/sleep?from=${from}&to=${to}&tz=${tz}`,
    { ...opts, alsoIn: cacheName === SLEEP_CACHE_NAME ? PAST_SLEEP_CACHE_NAME : SLEEP_CACHE_NAME }); // Midnight moves a week from one to the other.
  return { ...read, value: read.value?.nights ?? null };
}
/** The week every screen reads: the nights that ended on a date's morning and the six before it. One range, because one stored copy serves all of them offline. */
export const fetchSleepWeek = (h: AccountHandle, date: string, opts: FetchOpts = {}) => 
  fetchSleep(h, addDays(date, -7), date, opts, date === todayIso() ? SLEEP_CACHE_NAME : PAST_SLEEP_CACHE_NAME);
export async function logSleep(h: AccountHandle, body: SleepCreate, opts: FetchOpts = {}): Promise<ManualSleep> {
  return ((await sendJson<{ sleep: ManualSleep }>(h, "/api/health/sleep", "POST", body, opts)) as { sleep: ManualSleep }).sleep;
}
export async function editSleep(h: AccountHandle, id: string, patch: SleepPatch, opts: FetchOpts = {}): Promise<void> {
  await sendJson(h, `/api/health/sleep/${encodeURIComponent(id)}`, "PATCH", patch, opts);
}
export async function deleteSleep(h: AccountHandle, id: string, rev: number, opts: FetchOpts = {}): Promise<void> {
  await sendJson(h, `/api/health/sleep/${encodeURIComponent(id)}?rev=${rev}`, "DELETE", undefined, opts);
}
