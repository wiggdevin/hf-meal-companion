"use client";
import { useEffect, useRef, useState } from "react";
import { AccountChanged, accountHandle, assertCurrent, currentAccountOrNull, isCurrent, type AccountHandle } from "@/lib/device/account";
import type { StoredAgentPrefs } from "@/lib/agent-prefs";
import { saveAgentPrefs } from "@/lib/agent-prefs-client";
import type { TargetsRequest, TargetsResponse } from "@/lib/api-types";
import { syncProfileSettings } from "@/lib/coach/apply-profile";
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
import { persistProfilePatch, persistTargetPin, type ProfilePatch, type TargetPin } from "./profile-write";
import { SETTINGS_WRITE_FAILED } from "./use-settings-write";

type PendingPins = { training?: number; rest?: number; protein?: number };
export type TargetsStatus = "loading" | "failed" | "needs_profile" | "ready";
const saveFor = (h: AccountHandle | null, s: Store) => (h === null ? saveStore(s) : saveStoreFor(h, s));
const localPatch = (h: AccountHandle | null, cur: Store, patch: Partial<Settings>): Store => {
  const next = { ...cur, settings: { ...cur.settings, ...patch } }; saveFor(h, next); return next;
};
const SAVE_ERR = "Couldn't save your targets — try again when you have a connection.";
const RESET_ERR = "Couldn't reset your targets — try again when you have a connection.";

/** Saves still on their way, of every screen with this controller. A person can move on before one lands, so the next screen waits for them and shows what they came to. */
const openWrites = new Set<Promise<unknown>>();
const EARLIER_WAIT_MS = 10_000;
const earlierWrites = () => Promise.race([Promise.allSettled(openWrites),
  new Promise<PromiseSettledResult<unknown>[]>((done) => setTimeout(done, EARLIER_WAIT_MS, []))]);

export async function fetchDailyIfEnabled(h: AccountHandle, from: string, to: string): Promise<DailyFetch | null> {
  const known = readBodyCapability();
  return (known !== "unknown" ? known : await probeBodyCapability()) === "disabled" ? null : fetchDaily(h, from, to);
}

export async function settingsDaily(h: AccountHandle, from: string, to: string): Promise<DailyFetch> {
  try { return (await fetchDailyIfEnabled(h, from, to)) ?? { response: null, fetchedAt: null, offline: false, disabled: true }; }
  catch (e) { if (e instanceof AccountChanged) throw e; return { response: null, fetchedAt: null, offline: true, disabled: false }; }
}

/** `health: false` leaves the health days alone, for a screen that does not show them. */
export function useSettingsController({ health = true }: { health?: boolean } = {}) {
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
    const h = health ? currentAccountOrNull() : null;
    if (!h) return;
    let active = true; const to = todayIso();
    void settingsDaily(h, isoDaysBefore(to, 21), to).then((r) => { if (active) setDaily(r); }).catch(() => {});
    return () => { active = false; };
  }, [health]);
  useEffect(() => {
    let here = true; live.current = true; refreshTargets();
    if (openWrites.size > 0) {
      const earlier = earlierWrites(); pinQueue.current = earlier;
      void earlier.then((results) => {
        if (!here) return;
        const failed = results.find((r) => r.status === "rejected" && !(r.reason instanceof AccountChanged));
        if (failed?.status === "rejected") setSaveError(refusalMessage(failed.reason, SETTINGS_WRITE_FAILED));
        setStore(loadStore()); refreshTargets();
      });
    }
    return () => { here = false; live.current = false; };
  }, []);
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
  // One queue for every save: each one reads the store after the one before it has landed.
  const inTurn = <T,>(fn: () => T | Promise<T>): Promise<T> => {
    const run = pinQueue.current.catch(() => {}).then(fn), done = () => { openWrites.delete(run); };
    pinQueue.current = run; openWrites.add(run); void run.then(done, done);
    return run;
  };
  const queuePin = <T,>(fn: () => Promise<T>, onOk: (v: T) => void, errMsg: string, onSettled?: () => void, ignoreAcct = true) => {
    void inTurn(fn).then((v) => { onSettled?.(); onOk(v); }, (e: unknown) => {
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
    bodySheetOpen, setBodySheetOpen, loadSources, resetTargets, saveTargets, clearSaveError: () => setSaveError(null),
    writeProfile: (patch: ProfilePatch) => {
      setSaveError(null);
      const h = currentAccountOrNull();
      return inTurn(() => {
        if (h !== null) assertCurrent(h);
        return persistProfilePatch(loadStore(), patch);
      }).then((n) => { setStore(n); refreshTargets(); },
        (e: unknown) => { if (!(e instanceof AccountChanged)) throw e; });
    },
    writeAgent: (patch: StoredAgentPrefs) => {
      setSaveError(null); const h = currentAccountOrNull();
      return inTurn(() => { if (h !== null) assertCurrent(h); return saveAgentPrefs(patch); })
        .then(setStore, (e: unknown) => { if (!(e instanceof AccountChanged)) throw e; });
    },
    setTrainingKcal: (kcal: number) => writePin({ dayType: "training", kcal }, { training: kcal }),
    setRestKcal: (kcal: number) => writePin({ dayType: "rest", kcal }, { rest: kcal }),
    setProteinG: (proteinG: number) => writePin({ dayType: "both", proteinG }, { protein: proteinG }),
    setShiftMinutes: (shiftMinutes: number) => commit({ shiftMinutes }),
    setMealsPerDay: (mealsPerDay: number) => {
      if (!Number.isInteger(mealsPerDay) || mealsPerDay < 2 || mealsPerDay > 6) return;
      const next = localPatch(null, loadStore(), { mealsPerDay }); setStore(next);
      void syncProfileSettings(next.settings, accountHandle(), ["mealsPerDay"]).catch(() =>
        setSaveError("Couldn't save your meal count — try again when you have a connection."));
    },
    setSlotTime: (slot: SlotId, time: string | null) => {
      const slotTimes = { ...s.slotTimes }; if (time === null) delete slotTimes[slot]; else slotTimes[slot] = time; commit({ slotTimes });
    },
    openTargetSheet: () => setTargetSheetOpen(true),
    closeTargetSheet: () => { setTargetSheetOpen(false); setSaveError(null); },
  };
}
