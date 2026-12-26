/** Per-account sync lifecycle: foreground/online/save/outbox triggers, midnight target day roll, Undo flush. */
import { flushPendingUndos } from "@/lib/coach/undo-client";
import { restoreQueuedMemberships } from "@/lib/foods/prefs-client";
import { isCurrent, onAccountGone, onAccountReady, type AccountHandle } from "@/lib/device/account";
import { loadStore, setOnSave, setOnScheduleEdit } from "@/lib/store";
import { pingWarm } from "@/lib/warm-client";
import { msUntilNextLocalDay, targetDayRoll } from "@/lib/targets/day-roll";
import { PROGRAM_CHANGED } from "@/lib/training/active-program";
import { SCHEDULE_CHANGED } from "@/lib/training/schedule";
import { restoreCachedPlanDays } from "./plan-cache";
import { SYNCED_EVENT, syncedAnnouncements } from "./client";
import { OUTBOX_QUEUED_EVENT } from "./outbox";
import { queueScheduleEdit } from "./schedule-settings";
import { syncThenCatchUp } from "./post-sync";

const SAVE_DEBOUNCE_MS = 1500;

export type AccountSyncDeps = {
  run?: (h: AccountHandle) => Promise<void>; win?: Window; queueSchedule?: typeof queueScheduleEdit;
  flushUndos?: (h: AccountHandle) => Promise<void>; rollTargetDay?: () => boolean;
};
const defaultRun = (h: AccountHandle) => syncThenCatchUp(h, () => loadStore().foods);
export function startAccountSync(h: AccountHandle, deps: AccountSyncDeps = {}): () => void {
  const win = deps.win ?? window, doc = win.document, pass = deps.run ?? defaultRun;
  const flushUndos = deps.flushUndos ?? ((handle: AccountHandle) => flushPendingUndos(handle));
  let stopped = false, timer: number | null = null, announceScheduled = false;
  const emitSynced = () => { if (!stopped) win.dispatchEvent(new Event(SYNCED_EVENT)); };
  const run = (announce = false): void => {
    if (stopped) return;
    const before = syncedAnnouncements();
    void pass(h).catch(() => {})
      .then(() => { if (announce && isCurrent(h) && syncedAnnouncements() === before) emitSynced(); })
      .then(() => (stopped ? undefined : flushUndos(h))).catch(() => {});
  };
  void restoreCachedPlanDays(h).then((count) => { if (count) emitSynced(); }).catch(() => {});
  void restoreQueuedMemberships(h).then((count) => { if (count) emitSynced(); }).catch(() => {});
  const roll = deps.rollTargetDay ?? targetDayRoll(h);
  let midnight: number | null = null;
  const rollDay = () => { if (!stopped && roll()) emitSynced(); };
  const armMidnight = () => { midnight = win.setTimeout(() => { rollDay(); armMidnight(); }, msUntilNextLocalDay()); };
  rollDay(); armMidnight(); run(true); void pingWarm();
  const onVisible = () => { if (doc.visibilityState !== "visible") return; rollDay(); void pingWarm(); run(true); };
  const onOnline = () => run(true);
  const scheduleRun = (announce = false) => {
    announceScheduled ||= announce;
    if (timer) win.clearTimeout(timer);
    timer = win.setTimeout(() => { timer = null; const next = announceScheduled; announceScheduled = false; run(next); },
      SAVE_DEBOUNCE_MS);
  };
  const onQueued = () => scheduleRun(true), onPlan = () => scheduleRun(), PLAN_EVENTS = [PROGRAM_CHANGED, SCHEDULE_CHANGED];
  doc.addEventListener("visibilitychange", onVisible);
  win.addEventListener("online", onOnline); win.addEventListener(OUTBOX_QUEUED_EVENT, onQueued);
  for (const event of PLAN_EVENTS) win.addEventListener(event, onPlan);
  setOnSave(() => scheduleRun());
  const queueSchedule = deps.queueSchedule ?? queueScheduleEdit;
  let scheduleChain: Promise<void> = Promise.resolve();
  setOnScheduleEdit((owner, settings) => {
    if (stopped || owner.userId !== h.userId) return;
    scheduleChain = scheduleChain.then(() => queueSchedule(h, settings)).catch(() => {});
  });
  return () => {
    stopped = true;
    doc.removeEventListener("visibilitychange", onVisible);
    win.removeEventListener("online", onOnline); win.removeEventListener(OUTBOX_QUEUED_EVENT, onQueued);
    for (const event of PLAN_EVENTS) win.removeEventListener(event, onPlan);
    if (timer) win.clearTimeout(timer);
    if (midnight) win.clearTimeout(midnight);
    setOnSave(null); setOnScheduleEdit(null);
  };
}

export function mountAccountSync(start: typeof startAccountSync = startAccountSync): () => void {
  let stop: (() => void) | null = null;
  const offReady = onAccountReady((h) => { stop?.(); stop = start(h); });
  const offGone = onAccountGone(() => { stop?.(); stop = null; });
  return () => { offReady(); offGone(); stop?.(); stop = null; };
}
