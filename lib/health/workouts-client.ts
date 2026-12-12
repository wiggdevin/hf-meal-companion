/**
 * Client side of workouts and hand-logged sleep (Lane 4). Reads keep the server's last answer per
 * window for offline use (`lib/health/cached-read.ts`); writes go straight to the server and the
 * caller reads again after them. Nothing here writes Settings or the target revision.
 */
import type { AccountHandle } from "@/lib/device/account";
import { cachedRead, sendJson, type CachedRead } from "@/lib/health/cached-read";
import type { ManualSleep, SleepCreate, SleepNight, Workout, WorkoutCreate, WorkoutPatch }
  from "@/lib/health/workouts";

export const WORKOUTS_CACHE_NAME = "health_workouts";
export const SLEEP_CACHE_NAME = "health_sleep";

type FetchOpts = { fetchImpl?: typeof fetch };

export async function fetchWorkouts(h: AccountHandle, from: string, to: string, opts: FetchOpts = {}):
  Promise<CachedRead<Workout[]>> {
  const read = await cachedRead<{ workouts: Workout[] }>(h, WORKOUTS_CACHE_NAME, `${from}..${to}`,
    `/api/health/workouts?from=${from}&to=${to}`, opts);
  return { ...read, value: read.value?.workouts ?? null };
}

export async function logWorkout(h: AccountHandle, body: WorkoutCreate, opts: FetchOpts = {}): Promise<Workout> {
  const res = await sendJson<{ workout: Workout }>(h, "/api/health/workouts", "POST", body, opts);
  return (res as { workout: Workout }).workout;
}

/** A stale `rev` answers 409 `stale`; a vendor row refuses anything but RPE and notes (422). */
export async function editWorkout(h: AccountHandle, id: string, patch: WorkoutPatch,
  opts: FetchOpts = {}): Promise<Workout> {
  const res = await sendJson<{ workout: Workout }>(h, `/api/health/workouts/${encodeURIComponent(id)}`,
    "PATCH", patch, opts);
  return (res as { workout: Workout }).workout;
}

export async function deleteWorkout(h: AccountHandle, id: string, rev: number | null,
  opts: FetchOpts = {}): Promise<void> {
  const query = rev === null ? "" : `?rev=${rev}`;
  await sendJson<null>(h, `/api/health/workouts/${encodeURIComponent(id)}${query}`, "DELETE", undefined, opts);
}

export async function fetchSleep(h: AccountHandle, from: string, to: string, opts: FetchOpts = {}):
  Promise<CachedRead<SleepNight[]>> {
  const read = await cachedRead<{ nights: SleepNight[] }>(h, SLEEP_CACHE_NAME, `${from}..${to}`,
    `/api/health/sleep?from=${from}&to=${to}`, opts);
  return { ...read, value: read.value?.nights ?? null };
}

/** `requestId` makes a retried post land once (the server replays the first row). */
export async function logSleep(h: AccountHandle, body: SleepCreate, opts: FetchOpts = {}): Promise<ManualSleep> {
  const res = await sendJson<{ sleep: ManualSleep }>(h, "/api/health/sleep", "POST", body, opts);
  return (res as { sleep: ManualSleep }).sleep;
}
