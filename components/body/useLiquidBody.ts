"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { currentAccountOrNull, type AccountHandle } from "@/lib/device/account";
import { readAccountItem, removeAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import type { CachedRead } from "@/lib/health/cached-read";
import { deleteWorkout, editWorkout, fetchSleepWeek, fetchWorkouts, logSleep, logWorkout } from "@/lib/health/workouts-client";
import { quickLogBody, quickSleepBody, type SentSleep, type SleepNight, type Workout, type WorkoutCreate } from "@/lib/health/workouts";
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

/** The quick logs not known to be saved, on the phone too: after a reload the same tap sends the same entry again. */
type Sent = { workout_log_sent: WorkoutCreate; sleep_log_sent: SentSleep };
function stored<K extends keyof Sent>(h: AccountHandle, name: K): Sent[K] | null {
  try { return JSON.parse(readAccountItem(h, name) ?? "null") as Sent[K] | null; } catch { return null; }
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
  const handle = useRef<AccountHandle | null>(null), failed = useRef<Partial<Sent>>({});
  const week = useRef({ read: 0, live: "", shown: "" });
  /** While this hook says that something was saved: it has read that already. */
  const own = useRef(false);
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
    const onChanged = () => { if (!own.current) onSynced(); };
    window.addEventListener(SYNCED_EVENT, onSynced); window.addEventListener(BODY_CHANGED_EVENT, onChanged);
    return () => { window.removeEventListener(SYNCED_EVENT, onSynced); window.removeEventListener(BODY_CHANGED_EVENT, onChanged); };
  }, [today, readDynamic, readWorkouts, readSleep]); // Every read here is of a window that ends today.

  const withHandle = useCallback(async (fn: (h: AccountHandle) => Promise<unknown>) => {
    if (!handle.current) return false;
    try { await fn(handle.current); own.current = true; window.dispatchEvent(new Event(BODY_CHANGED_EVENT)); return true; } catch { return false; } finally { own.current = false; }
  }, []);
  const sentLog = <K extends keyof Sent>(h: AccountHandle, name: K): Sent[K] | null => failed.current[name] ?? stored(h, name);
  const keepLog = <K extends keyof Sent>(h: AccountHandle, name: K, log?: Sent[K]) => {
    // Here only when the phone cannot store it: every open screen must see the same log.
    failed.current[name] = log && !writeAccountItem(h, name, JSON.stringify(log)) ? log : undefined;
    if (!log) removeAccountItem(h, name);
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
      const log = async (sent: WorkoutCreate | null): Promise<unknown> => {
        const body = quickLogBody(sent, input, new Date(), localZone());
        keepLog(h, "workout_log_sent", body);
        // Removed on another device since: this tap is a new session. When it was removed here meanwhile, the log is not kept any more.
        return (await logWorkout(h, body)).removed && sentLog(h, "workout_log_sent")?.requestId === body.requestId && log(null);
      };
      await log(sentLog(h, "workout_log_sent")); keepLog(h, "workout_log_sent"); await refreshW(h);
    }),
    removeWorkout: (w: Workout) => withHandle(async (h) => {
      const sent = sentLog(h, "workout_log_sent"); // Forgotten first: sent again, it would answer "saved" for the removed session.
      if (w.source === "manual" && sent?.modality === w.modality && Date.parse(sent.start) === Date.parse(w.start)) keepLog(h, "workout_log_sent");
      await deleteWorkout(h, w.id, w.rev); await refreshW(h);
    }),
    setWorkoutRpe: (w: Workout, rpe: number | null) => withHandle(async (h) => {
      await editWorkout(h, w.id, { rev: w.rev, rpe }); await refreshW(h);
    }),
    logSleep: (hours: number, quality: number | null) => withHandle(async (h) => {
      const log = quickSleepBody(sentLog(h, "sleep_log_sent"), hours, quality, new Date(), localZone());
      keepLog(h, "sleep_log_sent", log); await logSleep(h, log.body); keepLog(h, "sleep_log_sent");
      await Promise.all([readSleep(h), readDynamic(h)]);
    }),
    retry: () => { if (handle.current) { setDynamicStatus("loading"); void readDynamic(handle.current); } },
  };
}
