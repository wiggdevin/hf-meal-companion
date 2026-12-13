"use client";

/**
 * The data half of the Lane 4 Body cards: today's Liquid Dynamic Nutrition read, its preferences,
 * the last seven days of workouts and sleep, and the writes the cards make. The cards themselves
 * take props only. Every write is followed by a fresh read of what it changes, so the overlay
 * always reflects the server's answer and never a number computed on the phone.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { currentAccountOrNull, type AccountHandle } from "@/lib/device/account";
import type { CachedRead } from "@/lib/health/cached-read";
import { deleteWorkout, editWorkout, fetchSleep, fetchWorkouts, logSleep, logWorkout }
  from "@/lib/health/workouts-client";
import {
  lastNightWake, quickLogBody, sleepFromHours, type SleepNight, type Workout, type WorkoutCreate,
} from "@/lib/health/workouts";
import type { WorkoutModality } from "@/lib/health/contract";
import { fetchDynamic, fetchDynamicPreferences, saveDynamicPreferences } from "@/lib/nutrition/dynamic-client";
import type { LiquidDynamicResult, LiquidPreferences } from "@/lib/nutrition/liquid-dynamic-types";
import { SYNCED_EVENT } from "@/lib/sync/client";

export type LoadState = "loading" | "ready" | "error";

export type WorkoutLogInput = { modality: WorkoutModality; minutes: number; activeKcal: number | null;
  rpe: number | null };

export type LiquidBodyData = {
  dynamic: CachedRead<LiquidDynamicResult> | null; dynamicStatus: LoadState;
  preferences: LiquidPreferences | null; savingPreferences: boolean;
  workouts: CachedRead<Workout[]> | null; sleep: CachedRead<SleepNight[]> | null;
  setPreferences: (next: LiquidPreferences) => Promise<boolean>;
  logWorkout: (input: WorkoutLogInput) => Promise<boolean>;
  removeWorkout: (workout: Workout) => Promise<boolean>;
  setWorkoutRpe: (workout: Workout, rpe: number | null) => Promise<boolean>;
  logSleep: (hours: number, quality: number | null) => Promise<boolean>;
  retry: () => void;
};

/** The phone's own calendar date, `offsetDays` from `now`. */
export function localDate(offsetDays = 0, now: Date = new Date()): string {
  const d = new Date(now.getTime());
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function localZone(): string {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch { return "UTC"; }
}

function requestId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID() : `sleep-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

async function attempt(work: () => Promise<unknown>): Promise<boolean> {
  try { await work(); return true; } catch { return false; }
}

export function useLiquidBody(): LiquidBodyData {
  const [dynamic, setDynamic] = useState<CachedRead<LiquidDynamicResult> | null>(null);
  const [dynamicStatus, setDynamicStatus] = useState<LoadState>("loading");
  const [preferences, setPrefs] = useState<LiquidPreferences | null>(null);
  const [savingPreferences, setSaving] = useState(false);
  const [workouts, setWorkouts] = useState<CachedRead<Workout[]> | null>(null);
  const [sleep, setSleep] = useState<CachedRead<SleepNight[]> | null>(null);
  const handle = useRef<AccountHandle | null>(null);
  /** The quick log whose save last failed; the next tap sends it again (`quickLogBody`). */
  const failedLog = useRef<WorkoutCreate | null>(null);
  /** Only the newest read of each kind may land. */
  const reads = useRef({ dynamic: 0, workouts: 0, sleep: 0 });

  const readDynamic = useCallback((h: AccountHandle): Promise<void> => {
    const mine = ++reads.current.dynamic;
    const today = localDate();
    return fetchDynamic(h, today, today, localZone()).then((next) => {
      if (mine !== reads.current.dynamic) return;
      if (next.disabled || !next.value) {
        setDynamic(null);
        setDynamicStatus("error");
        return;
      }
      setDynamic(next);
      setDynamicStatus("ready");
    }, () => {
      if (mine !== reads.current.dynamic) return;
      setDynamic(null);
      setDynamicStatus("error");
    });
  }, []);

  const readWorkouts = useCallback((h: AccountHandle): Promise<void> => {
    const mine = ++reads.current.workouts;
    return fetchWorkouts(h, localDate(-6), localDate())
      .then((next) => { if (mine === reads.current.workouts) setWorkouts(next); }, () => {});
  }, []);

  const readSleep = useCallback((h: AccountHandle): Promise<void> => {
    const mine = ++reads.current.sleep;
    return fetchSleep(h, localDate(-6), localDate())
      .then((next) => { if (mine === reads.current.sleep) setSleep(next); }, () => {});
  }, []);

  useEffect(() => {
    const h = currentAccountOrNull();
    handle.current = h;
    if (h === null) return;
    void readDynamic(h);
    void readWorkouts(h);
    void readSleep(h);
    void fetchDynamicPreferences(h).then(setPrefs, () => {});
    // Intake and device data change the overlay; a sync pass reads it again.
    const onSynced = () => { void readDynamic(h); };
    window.addEventListener(SYNCED_EVENT, onSynced);
    return () => { window.removeEventListener(SYNCED_EVENT, onSynced); };
  }, [readDynamic, readWorkouts, readSleep]);

  const withHandle = useCallback(async (work: (h: AccountHandle) => Promise<unknown>) => {
    const h = handle.current;
    if (h === null) return false;
    return attempt(() => work(h));
  }, []);

  const setPreferences = useCallback(async (next: LiquidPreferences) => {
    setSaving(true);
    const ok = await withHandle(async (h) => {
      setPrefs(await saveDynamicPreferences(h, next));
      await readDynamic(h);
    });
    setSaving(false);
    return ok;
  }, [withHandle, readDynamic]);

  const afterWorkoutChange = useCallback(async (h: AccountHandle) => {
    await Promise.all([readWorkouts(h), readDynamic(h)]);
  }, [readWorkouts, readDynamic]);

  return {
    dynamic, dynamicStatus, preferences, savingPreferences, workouts, sleep, setPreferences,
    logWorkout: (input) => withHandle(async (h) => {
      const body = quickLogBody(failedLog.current, input, new Date(), localZone());
      failedLog.current = body;
      await logWorkout(h, body);
      failedLog.current = null;
      await afterWorkoutChange(h);
    }),
    removeWorkout: (workout) => withHandle(async (h) => {
      await deleteWorkout(h, workout.id, workout.rev);
      await afterWorkoutChange(h);
    }),
    setWorkoutRpe: (workout, rpe) => withHandle(async (h) => {
      await editWorkout(h, workout.id, { rev: workout.rev, rpe });
      await afterWorkoutChange(h);
    }),
    logSleep: (hours, quality) => withHandle(async (h) => {
      const tz = localZone();
      await logSleep(h, sleepFromHours(hours, lastNightWake(new Date(), tz), tz, quality, requestId()));
      await Promise.all([readSleep(h), readDynamic(h)]);
    }),
    retry: () => {
      const h = handle.current;
      if (h === null) return;
      setDynamicStatus("loading");
      void readDynamic(h);
    },
  };
}
