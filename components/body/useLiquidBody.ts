"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { currentAccountOrNull, type AccountHandle } from "@/lib/device/account";
import { readAccountItem, removeAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import type { CachedRead } from "@/lib/health/cached-read";
import { deleteWorkout, editWorkout, fetchSleepWeek, fetchWorkouts, logSleep, logWorkout } from "@/lib/health/workouts-client";
import { lastNightWake, quickLogBody, sleepFromHours, type SleepNight, type Workout, type WorkoutCreate } from "@/lib/health/workouts";
import type { WorkoutModality } from "@/lib/health/contract";
import { fetchDynamic, fetchDynamicPreferences, saveDynamicPreferences } from "@/lib/nutrition/dynamic-client";
import type { LiquidDynamicResult, LiquidPreferences } from "@/lib/nutrition/liquid-dynamic-types";
import { BODY_CHANGED_EVENT } from "@/lib/health/body-changed";
import { useToday } from "@/components/training/useToday";
import { SYNCED_EVENT } from "@/lib/sync/client";

export type LoadState = "loading" | "ready" | "error";
export type WorkoutLogInput = { modality: WorkoutModality; minutes: number; activeKcal: number | null; rpe: number | null };
export function localDate(offsetDays = 0, now = new Date()): string {
  const d = new Date(now.getTime()); d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
const localZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch { return "UTC"; } };
const requestId = () => typeof crypto !== "undefined" && "randomUUID" in crypto
  ? crypto.randomUUID() : `sleep-${Date.now()}-${Math.random().toString(36).slice(2)}`;

/** The quick log not known to be saved, on the phone too: after a reload the same tap sends the same session again. */
const SENT_LOG = "workout_log_sent";
function storedLog(h: AccountHandle): WorkoutCreate | null {
  try { return JSON.parse(readAccountItem(h, SENT_LOG) ?? "null") as WorkoutCreate | null; } catch { return null; }
}

const UNREAD = { value: null, fetchedAt: null, offline: false, disabled: false };

export function useLiquidBody() {
  const [dynamic, setDynamic] = useState<CachedRead<LiquidDynamicResult> | null>(null);
  const [dynamicStatus, setDynamicStatus] = useState<LoadState>("loading");
  const [preferences, setPrefs] = useState<LiquidPreferences | null>(null);
  const [savingPreferences, setSaving] = useState(false);
  const [workouts, setWorkouts] = useState<CachedRead<Workout[]> | null>(null);
  const [sleep, setSleep] = useState<CachedRead<SleepNight[]> | null>(null);
  const today = useToday();
  const handle = useRef<AccountHandle | null>(null), failedLog = useRef<WorkoutCreate | null>(null);
  const week = useRef({ read: 0, live: "", shown: "" });
  const reads = useRef({ dynamic: 0, workouts: 0, sleep: 0 });

  const readDynamic = useCallback((h: AccountHandle) => {
    const mine = ++reads.current.dynamic, today = localDate();
    return fetchDynamic(h, today, today, localZone()).then((next) => {
      if (mine !== reads.current.dynamic) return;
      if (next.disabled || !next.value) { setDynamic(null); setDynamicStatus("error"); return; }
      setDynamic(next); setDynamicStatus("ready");
    }, () => { if (mine === reads.current.dynamic) { setDynamic(null); setDynamicStatus("error"); } });
  }, []);
  const readWorkouts = useCallback((h: AccountHandle) => {
    const mine = ++reads.current.workouts, day = localDate();
    return fetchWorkouts(h, localDate(-6), day).then((n) => {
      if (day !== localDate() || (n.offline ? week.current.live === day : mine <= week.current.read)) return; // A stored copy fills in only until a live answer comes.
      week.current = n.offline ? { ...week.current, shown: day } : { read: mine, live: day, shown: day };
      setWorkouts(n);
    },
      () => { if (day === localDate() && week.current.shown !== day) setWorkouts(UNREAD); }); // This week's sessions stand; last week's do not.
  }, []);
  const readSleep = useCallback((h: AccountHandle) => {
    const mine = ++reads.current.sleep;
    return fetchSleepWeek(h, localDate()).then((n) => { if (mine === reads.current.sleep) setSleep(n); }, () => { if (mine === reads.current.sleep) setSleep(UNREAD); });
  }, []);

  useEffect(() => {
    const h = currentAccountOrNull(); handle.current = h;
    if (!h) return;
    void readDynamic(h); void readWorkouts(h); void readSleep(h);
    void fetchDynamicPreferences(h).then(setPrefs, () => {});
    const onSynced = () => { void readDynamic(h); void readSleep(h); void readWorkouts(h); }; // Together: the food read rests on last night.
    window.addEventListener(SYNCED_EVENT, onSynced);
    return () => window.removeEventListener(SYNCED_EVENT, onSynced);
  }, [today, readDynamic, readWorkouts, readSleep]); // Every read here is of a window that ends today.

  const withHandle = useCallback(async (fn: (h: AccountHandle) => Promise<unknown>) => {
    if (!handle.current) return false;
    try { await fn(handle.current); window.dispatchEvent(new Event(BODY_CHANGED_EVENT)); return true; } catch { return false; }
  }, []);
  const keepLog = (h: AccountHandle, body: WorkoutCreate | null) => {
    failedLog.current = body;
    if (body) writeAccountItem(h, SENT_LOG, JSON.stringify(body)); else removeAccountItem(h, SENT_LOG);
  };
  const refreshW = (h: AccountHandle) => Promise.all([readWorkouts(h), readDynamic(h)]);
  const setPreferences = useCallback(async (next: LiquidPreferences) => {
    setSaving(true);
    const ok = await withHandle(async (h) => { setPrefs(await saveDynamicPreferences(h, next)); await readDynamic(h); });
    setSaving(false); return ok;
  }, [withHandle, readDynamic]);

  return {
    dynamic, dynamicStatus, preferences, savingPreferences, workouts, sleep, setPreferences,
    logWorkout: (input: WorkoutLogInput) => withHandle(async (h) => {
      const body = quickLogBody(failedLog.current ?? storedLog(h), input, new Date(), localZone());
      keepLog(h, body); await logWorkout(h, body); keepLog(h, null); await refreshW(h);
    }),
    removeWorkout: (w: Workout) => withHandle(async (h) => {
      const sent = failedLog.current ?? storedLog(h); // Forgotten first: sent again, it would answer "saved" for the removed session.
      if (w.source === "manual" && sent?.modality === w.modality && Date.parse(sent.start) === Date.parse(w.start)) keepLog(h, null);
      await deleteWorkout(h, w.id, w.rev); await refreshW(h);
    }),
    setWorkoutRpe: (w: Workout, rpe: number | null) => withHandle(async (h) => {
      await editWorkout(h, w.id, { rev: w.rev, rpe }); await refreshW(h);
    }),
    logSleep: (hours: number, quality: number | null) => withHandle(async (h) => {
      const tz = localZone();
      await logSleep(h, sleepFromHours(hours, lastNightWake(new Date(), tz), tz, quality, requestId()));
      await Promise.all([readSleep(h), readDynamic(h)]);
    }),
    retry: () => { if (handle.current) { setDynamicStatus("loading"); void readDynamic(handle.current); } },
  };
}
