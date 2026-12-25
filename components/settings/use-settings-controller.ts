"use client";
import { useEffect, useRef, useState } from "react";
import { AccountChanged, accountHandle, assertCurrent, currentAccountOrNull, isCurrent, type AccountHandle } from "@/lib/device/account";
import type { TargetsRequest, TargetsResponse } from "@/lib/api-types";
import { applySetTargets, applyUpdateProfile, syncProfileSettings } from "@/lib/coach/apply-profile";
import type { ApplyResult } from "@/lib/coach/apply-shared";
import { canOpenTargetsSheet, postTargets, targetsToSheetInitial } from "@/lib/estimator-client";
import { fetchDaily, type DailyFetch } from "@/lib/health-client";
import { probeBodyCapability, readBodyCapability } from "@/lib/health/capability";
import { isoDaysBefore, isSameLocalDay, todayIso } from "@/lib/settings/date";
import { loadStore, saveStore, saveStoreFor } from "@/lib/store";
import { SYNCED_EVENT } from "@/lib/sync/client";
import { fetchTargetState } from "@/lib/targets/client";
import { settingsWithTargetRevision } from "@/lib/targets/revision";
import type { MacroFloors } from "@/lib/targets/percent";
import { refusalMessage } from "@/lib/targets/refusal";
import type { Settings, SlotId, Store } from "@/lib/types";

type ProfileWriteAction = Omit<Parameters<typeof applyUpdateProfile>[0], "actionId" | "flagged">;
type TargetWriteAction = Omit<Parameters<typeof applySetTargets>[0], "actionId" | "flagged">;
export type ProfilePatch = Partial<Pick<Settings,
  "heightCm" | "heightUnit" | "weightKg" | "weightUnit" | "birthYear" | "sex" | "bodyFatPct"
  | "bodyFatSource" | "bodyFatMeasuredOn" | "activityLevel" | "goal" | "goalRateBpWeek" | "trainingWeekdays">>;
type TargetPin = Omit<TargetWriteAction, "kind">;
type PendingPins = { training?: number; rest?: number; protein?: number };
export type TargetsStatus = "loading" | "failed" | "needs_profile" | "ready";
export type SettingsWriteDeps = {
  applyProfile: (action: ProfileWriteAction) => Promise<ApplyResult>;
  applyTargets: (action: TargetWriteAction) => Promise<ApplyResult>;
  syncProfile: typeof syncProfileSettings; load: typeof loadStore; save: typeof saveStore;
};
const WRITE_DEPS: SettingsWriteDeps = {
  applyProfile: (a) => applyUpdateProfile({ ...a, actionId: "settings", flagged: [] }),
  applyTargets: (a) => applySetTargets({ ...a, actionId: "settings", flagged: [] }),
  syncProfile: syncProfileSettings, load: loadStore, save: saveStore,
};
const ACTION_KEYS = new Set<string>(["heightCm", "weightKg", "birthYear", "sex", "bodyFatPct",
  "bodyFatSource", "bodyFatMeasuredOn", "activityLevel", "goal", "goalRateBpWeek", "trainingWeekdays"]);
const saveFor = (h: AccountHandle | null, s: Store) => (h === null ? saveStore(s) : saveStoreFor(h, s));
const localPatch = (h: AccountHandle | null, cur: Store, patch: Partial<Settings>): Store => {
  const next = { ...cur, settings: { ...cur.settings, ...patch } }; saveFor(h, next); return next;
};
const SAVE_ERR = "Couldn't save your targets — try again when you have a connection.";
const RESET_ERR = "Couldn't reset your targets — try again when you have a connection.";

export async function persistProfilePatch(current: Store, patch: ProfilePatch, deps: SettingsWriteDeps = WRITE_DEPS): Promise<Store> {
  const action: Record<string, unknown> = {}, direct: ProfilePatch = {};
  for (const [k, v] of Object.entries(patch) as Array<[keyof ProfilePatch, unknown]>) {
    if (k === "heightUnit" || k === "weightUnit") Object.assign(direct, { [k]: v });
    else if (ACTION_KEYS.has(k)) action[k] = v;
  }
  const h = currentAccountOrNull(), check = () => { if (h !== null) assertCurrent(h); };
  let latest = current;
  if (Object.keys(action).length) {
    const r = await deps.applyProfile({ kind: "update_profile", ...action } as ProfileWriteAction);
    check();
    if (r.status === "failed") throw new Error(r.reason);
    latest = deps.load();
  }
  if (Object.keys(direct).length) {
    const next: Store = { ...latest, settings: { ...latest.settings, ...direct } };
    check();
    await deps.syncProfile(next.settings, h ?? undefined, Object.keys(direct) as (keyof Settings)[]);
    check(); deps.save(next); latest = next;
  }
  return latest;
}

export async function persistTargetPin(pin: TargetPin, deps: SettingsWriteDeps = WRITE_DEPS): Promise<Store> {
  const h = currentAccountOrNull();
  const r = await deps.applyTargets({ kind: "set_targets", ...pin });
  if (h !== null) assertCurrent(h);
  if (r.status === "failed") throw new Error(r.reason);
  return deps.load();
}

export async function fetchDailyIfEnabled(h: AccountHandle, from: string, to: string): Promise<DailyFetch | null> {
  const known = readBodyCapability();
  return (known !== "unknown" ? known : await probeBodyCapability()) === "disabled" ? null : fetchDaily(h, from, to);
}

export async function settingsDaily(h: AccountHandle, from: string, to: string): Promise<DailyFetch> {
  try { return (await fetchDailyIfEnabled(h, from, to)) ?? { response: null, fetchedAt: null, offline: false, disabled: true }; }
  catch (e) { if (e instanceof AccountChanged) throw e; return { response: null, fetchedAt: null, offline: true, disabled: false }; }
}

export function useSettingsController() {
  const [store, setStore] = useState<Store | null>(null);
  const [daily, setDaily] = useState<DailyFetch | null>(null);
  const [targets, setTargets] = useState<TargetsResponse | null>(null);
  const [targetsLoadFailed, setTargetsLoadFailed] = useState(false);
  const [targetsLoaded, setTargetsLoaded] = useState(false);
  const [bodySheetOpen, setBodySheetOpen] = useState(false);
  const [targetSheetOpen, setTargetSheetOpen] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingPins>({});
  const [targetSaving, setTargetSaving] = useState(false);
  const pinQueue = useRef<Promise<unknown>>(Promise.resolve()), pinsInFlight = useRef(0);
  const live = useRef(false), generation = useRef(0), targetsRef = useRef<TargetsResponse | null>(null);

  const loadSources = () => {
    const h = currentAccountOrNull();
    if (h) { const to = todayIso(); void settingsDaily(h, isoDaysBefore(to, 21), to).then(setDaily).catch(() => {}); }
  };
  const refreshTargets = () => {
    const id = ++generation.current;
    void fetchTargetState().then(
      (res) => {
        if (!live.current || id !== generation.current) return;
        targetsRef.current = res.target; setTargets(res.target); setTargetsLoaded(true); setTargetsLoadFailed(false);
        if (pinsInFlight.current === 0) setPending({});
      },
      () => {
        if (!live.current || id !== generation.current) return;
        setTargetsLoadFailed((f) => f || targetsRef.current === null);
        if (pinsInFlight.current === 0) setPending({});
      },
    );
  };

  // Exactly 3 mount effects (settings-page-markup effect budget).
  useEffect(() => {
    const h = currentAccountOrNull();
    if (!h) return;
    let active = true; const to = todayIso();
    void settingsDaily(h, isoDaysBefore(to, 21), to).then((r) => { if (active) setDaily(r); }).catch(() => {});
    return () => { active = false; };
  }, []);
  useEffect(() => { live.current = true; refreshTargets(); return () => { live.current = false; }; }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setStore(loadStore());
    const onSynced = () => setStore(loadStore());
    window.addEventListener(SYNCED_EVENT, onSynced);
    return () => window.removeEventListener(SYNCED_EVENT, onSynced);
  }, []);

  if (!store) return null;
  const s = store.settings, trainingResolved = targets?.resolved.training ?? null, restResolved = targets?.resolved.rest ?? null;
  const targetsStatus: TargetsStatus = trainingResolved && restResolved ? "ready"
    : targetsLoaded ? "needs_profile" : targetsLoadFailed ? "failed" : "loading";
  const floors: MacroFloors | null = targets?.revision?.floors ?? null;
  const changedToday = s.changedAt ? isSameLocalDay(s.changedAt, todayIso()) : false;
  const commit = (patch: Partial<Settings>) => setStore(localPatch(null, loadStore(), patch));
  const pinCaption = (v: number | null, ok: boolean) => (v === null || !ok ? null : changedToday ? "Changed today by you." : "Pinned by you.");
  const queuePin = <T,>(fn: () => Promise<T>, onOk: (v: T) => void, errMsg: string, onSettled?: () => void, ignoreAcct = true) => {
    const run = pinQueue.current.catch(() => {}).then(fn); pinQueue.current = run;
    void run.then((v) => { onSettled?.(); onOk(v); }, (e: unknown) => {
      onSettled?.(); if (ignoreAcct && e instanceof AccountChanged) return; setSaveError(refusalMessage(e, errMsg));
    });
  };
  const writePin = (pin: TargetPin, shown: PendingPins) => {
    setSaveError(null); setPending((c) => ({ ...c, ...shown })); pinsInFlight.current += 1;
    const dec = () => { pinsInFlight.current -= 1; };
    queuePin(() => persistTargetPin(pin), (next) => { setStore(next); refreshTargets(); }, SAVE_ERR, () => {
      dec(); if (pinsInFlight.current === 0) setPending({});
    });
  };
  const resetTargets = () => {
    setSaveError(null); setPending({}); const h = currentAccountOrNull();
    queuePin(() => persistTargetPin({ dayType: "both", kcal: null, proteinG: null }), (next) => {
      if (h !== null && !isCurrent(h)) return; setStore(localPatch(h, next, { proteinLocked: true })); refreshTargets();
    }, RESET_ERR);
  };
  const saveTargets = (request: TargetsRequest) => {
    if (targetSaving) return;
    setSaveError(null); setTargetSaving(true); const h = currentAccountOrNull();
    queuePin(() => postTargets(request), (updated) => {
      if (h !== null && !isCurrent(h)) return;
      targetsRef.current = updated; setTargets(updated); setTargetSheetOpen(false);
      if (updated.revision) {
        const cur = loadStore(), next = { ...cur, settings: settingsWithTargetRevision(cur.settings, updated.revision) };
        saveFor(h, next); setStore(next); window.dispatchEvent(new Event(SYNCED_EVENT));
      }
    }, SAVE_ERR, () => setTargetSaving(false), false);
  };

  return {
    store, settings: s, daily, targets, targetsLoadFailed, targetsStatus, targetSheetOpen, saveError, targetSaving, floors,
    trainingResolved, restResolved,
    shownTrainingKcal: pending.training ?? trainingResolved?.kcal ?? null,
    shownRestKcal: pending.rest ?? restResolved?.kcal ?? null,
    shownProteinG: pending.protein ?? s.proteinG ?? trainingResolved?.protein ?? null,
    targetsPending: pending.training !== undefined || pending.rest !== undefined,
    retryTargets: () => { setTargetsLoadFailed(false); refreshTargets(); },
    trainingCaption: pinCaption(s.trainingKcal, trainingResolved !== null),
    restCaption: pinCaption(s.restKcal, restResolved !== null),
    proteinCaption: pinCaption(s.proteinG, trainingResolved !== null),
    trainingAlert: null, restAlert: null,
    anyPinned: s.trainingKcal !== null || s.restKcal !== null || s.proteinG !== null,
    canOpenTargets: canOpenTargetsSheet(targets) && floors !== null,
    targetInitial: targets ? targetsToSheetInitial(targets) : null,
    bodySheetOpen, setBodySheetOpen, loadSources, resetTargets, saveTargets,
    writeProfile: (patch: ProfilePatch) => {
      setSaveError(null);
      // One queue with the pins: each save reads the store after the one before it has landed.
      const h = currentAccountOrNull(), run = pinQueue.current.catch(() => {}).then(() => {
        if (h !== null) assertCurrent(h);
        return persistProfilePatch(loadStore(), patch);
      });
      pinQueue.current = run;
      return run.then((n) => { setStore(n); refreshTargets(); },
        (e: unknown) => { if (!(e instanceof AccountChanged)) throw e; });
    },
    setTrainingKcal: (kcal: number) => writePin({ dayType: "training", kcal }, { training: kcal }),
    setRestKcal: (kcal: number) => writePin({ dayType: "rest", kcal }, { rest: kcal }),
    setProteinG: (proteinG: number) => writePin({ dayType: "both", proteinG }, { protein: proteinG }),
    toggleProteinLock: () => commit({ proteinLocked: !s.proteinLocked }),
    setShiftMinutes: (shiftMinutes: number) => commit({ shiftMinutes }),
    setMealsPerDay: (mealsPerDay: number) => {
      if (!Number.isInteger(mealsPerDay) || mealsPerDay < 2 || mealsPerDay > 6) return;
      const next = localPatch(null, loadStore(), { mealsPerDay }); setStore(next);
      void syncProfileSettings(next.settings, accountHandle(), ["mealsPerDay"]).catch(() =>
        setSaveError("Couldn't save your meal count — try again when you have a connection."));
    },
    setSlotTime: (slot: SlotId, time: string | null) => {
      // The coach can have changed another meal since this page was drawn.
      const slotTimes = { ...loadStore().settings.slotTimes }; if (time === null) delete slotTimes[slot]; else slotTimes[slot] = time; commit({ slotTimes });
    },
    openTargetSheet: () => setTargetSheetOpen(true),
    closeTargetSheet: () => { setTargetSheetOpen(false); setSaveError(null); },
  };
}
