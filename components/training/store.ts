/** Account-scoped training store: local-first writes through one serialized chain, drained asynchronously. */
import { AccountChanged, isCurrent, type AccountHandle } from "@/lib/device/account";
import { keepPlanDate } from "@/lib/training/device-prefs";
import type { TrainingConflict } from "@/lib/training/local-entries";
import { refusalMessage, type ConflictSource } from "@/lib/training/messages";
import type { SessionDetails, SessionKind, TrainingSession, TrainingSummary } from "@/lib/training/schema";
import type { LocalTrainingSession, TimedOpInput } from "@/lib/training/sessions-client";
import { TrainingRefused } from "@/lib/training/shared";
import { currentTabId, isAnotherTabTag, wasTouchedByOtherTab } from "@/lib/training/tab-lock";

export type TrainingClient = typeof import("@/lib/training/sessions-client");
export type EndedMeta = { source: ConflictSource; hadConflict: boolean };
export type DistanceConflict = { opId: string; mineM: number | null; theirsM: number | null; code: string };
export type TrainingView = {
  sessions: LocalTrainingSession[] | null; unavailable: boolean; reached: boolean | null;
  unreadable: string | null; recent: TrainingSummary[]; ended: string[]; endedMeta: Record<string, EndedMeta>;
};
export type Refusal = { code: string; message: string } | null;
export type TimedOp = TimedOpInput;
type EndOp = Extract<TimedOp, { type: "finish" | "discard" }>;
export type RunEntry = { startedAt: Date; endedAt: Date; tz: string; details: Partial<SessionDetails> };
export type DistanceKind = Exclude<SessionKind, "lift">;
export type DistanceEntry = { kind: DistanceKind; startedAt: Date; endedAt: Date; tz: string; details: Partial<SessionDetails> };
export type TrainingStore = ReturnType<typeof createTrainingStore>;
export const isLive = (s: TrainingSession) => s.status === "active" || s.status === "paused";
const waits = (s: LocalTrainingSession) => isLive(s.session) && s.blocked === "active_session";
/** First conflicting run/ride distance edit so the user can choose which distance stands. */
export function distanceConflictOf(s: Pick<TrainingSession, "kind" | "details">, conflicts: readonly TrainingConflict[]): DistanceConflict | null {
  if (s.kind === "lift") return null;
  for (const c of conflicts) {
    if (c.code !== "stale" && c.code !== "already_finished") continue;
    const mineM = c.op.type === "details" ? c.op.patch.distanceM : c.op.type === "finish" ? c.op.details?.distanceM : undefined;
    if (mineM !== undefined && mineM !== s.details.distanceM) return { opId: c.op.opId, mineM, theirsM: s.details.distanceM, code: c.code };
  }
  return null;
}
const otherTab = (userId: string, tabId: string, s?: TrainingSession, opts?: { action?: "start" }) =>
  Boolean(wasTouchedByOtherTab(userId, opts?.action ? undefined : s?.id, { ...opts, myTabId: tabId })
    || s?.history.some((e) => isAnotherTabTag(e.op.device, tabId)));
const sourceFor = (userId: string, tabId: string, s?: TrainingSession, all?: readonly LocalTrainingSession[], blocked?: string | null): ConflictSource => {
  if (blocked === "active_session") {
    if (otherTab(userId, tabId, undefined, { action: "start" })) return "other_tab";
    const o = all?.find((x) => isLive(x.session) && x.session.id !== s?.id);
    return o?.session.history.some((h) => isAnotherTabTag(h.op.device, tabId)) ? "other_tab" : "other_device";
  }
  return s && otherTab(userId, tabId, s) ? "other_tab" : "other_device";
};
export function createTrainingStore(h: AccountHandle, client: TrainingClient, tabId: string = currentTabId()) {
  let view: TrainingView = { sessions: null, unavailable: false, reached: null, unreadable: null, recent: [], ended: [], endedMeta: {} };
  const listeners = new Set<() => void>();
  const refreshing = new Map<string, Promise<void>>();
  const ending = new Set<string>();
  let chain: Promise<unknown> = Promise.resolve();
  let running: Promise<void> | null = null;
  let wanted: "nothing" | "send" | "send and read" = "nothing";
  let [reads, shown] = [0, 0];
  let [live, liveConf] = [new Set<string>(), new Set<string>()];
  const opts = () => ({ tabId });
  const at = (t: Date) => (op: TimedOp): TimedOp => ({ at: t.toISOString(), ...op });
  const set = (patch: Partial<TrainingView>) => { if (isCurrent(h)) { view = { ...view, ...patch }; listeners.forEach((f) => f()); } };
  async function reload(news: Partial<TrainingView> = {}): Promise<void> {
    const read = ++reads;
    try {
      const sessions = await client.localTrainingSessions(h, opts());
      if (read < shown) { set(news); return; }
      shown = read;
      const [prevLive, prevConf] = [live, liveConf];
      live = new Set(sessions.filter((s) => isLive(s.session)).map((s) => s.session.id));
      liveConf = new Set(sessions.filter((s) => isLive(s.session) && s.conflicts.length > 0).map((s) => s.session.id));
      const ids = [...prevLive].filter((id) => !live.has(id) && !ending.delete(id));
      const meta: Record<string, EndedMeta> = {};
      for (const id of ids) {
        const held = sessions.find((s) => s.session.id === id);
        meta[id] = { source: otherTab(h.userId, tabId, held?.session) ? "other_tab" : "other_device",
          hadConflict: prevConf.has(id) || (held?.conflicts.length ?? 0) > 0 };
      }
      set({ ...news, sessions, unavailable: false, ended: [...new Set([...view.ended, ...ids])], endedMeta: { ...view.endedMeta, ...meta } });
    } catch (e) { if (!(e instanceof AccountChanged)) set({ ...news, unavailable: true }); }
  }
  async function sendOnce(read: boolean): Promise<void> {
    const alone = () => { const ss = view.sessions ?? []; return ss.some(waits) && !ss.some((s) => isLive(s.session) && !waits(s)); };
    await client.drainTrainingSessions(h, opts()); await reload();
    if (read || alone()) {
      await reload(await client.openLiveTrainingSession(h, opts()).then(
        ({ unreadable, recent }) => ({ reached: true, unreadable, recent }),
        (e: unknown) => (e instanceof AccountChanged ? {} : { reached: false })));
    }
    if (alone() && view.reached && view.unreadable === null) { await client.drainTrainingSessions(h, opts()); await reload(); }
  }
  function sync(read = false): Promise<void> {
    if (read || wanted === "nothing") wanted = read ? "send and read" : "send";
    if (running) return running;
    return (running = (async () => {
      try {
        while (wanted !== "nothing" && isCurrent(h)) {
          const now = wanted; wanted = "nothing";
          try { await sendOnce(now === "send and read"); } catch { /* account gone */ }
        }
      } finally { running = null; }
      if (wanted !== "nothing" && isCurrent(h)) return sync(wanted === "send and read");
    })());
  }
  const one = (work: () => Promise<unknown>, sessionId?: string): Promise<Refusal> => {
    const r = chain.then(async (): Promise<Refusal> => {
      try { await work(); await reload(); return null; }
      catch (e) {
        await reload();
        if (e instanceof TrainingRefused) {
          const t = sessionId ? view.sessions?.find((s) => s.session.id === sessionId) : undefined;
          return { code: e.code, message: refusalMessage(e.code, sourceFor(h.userId, tabId, t?.session, view.sessions ?? undefined, t?.blocked)) };
        }
        return e instanceof AccountChanged ? { code: "account", message: "You are signed in to another account now." }
          : { code: "failed", message: "That didn't work. Nothing was changed. Try again." };
      } });
    chain = r; return r;
  };
  const oneThenSync = async (work: () => Promise<unknown>, read = false, id?: string): Promise<Refusal> => {
    const r = await one(work, id); if (!r) void sync(read); return r;
  };
  /** A start that finds a session in the way says nothing: that session is on the page by then, and words kept from here outlive it. */
  const starts = async (work: () => Promise<unknown>): Promise<Refusal> => {
    const r = await oneThenSync(work); return r?.code === "active_session" ? null : r;
  };
  const ends = async (id: string, work: () => Promise<unknown>): Promise<Refusal> => {
    ending.add(id); const r = await oneThenSync(work, true, id); if (r) ending.delete(id); return r;
  };
  const finishPast = (kind: SessionKind, startedAt: Date, endedAt: Date, tz: string, details: Partial<SessionDetails>, made?: (id: string) => void) =>
    oneThenSync(() => client.startTrainingSession(h, { kind, origin: "web", tz, startedAt: startedAt.toISOString() }, opts(),
      (s) => { made?.(s.id); return [{ type: "finish", at: endedAt.toISOString(), baseRev: s.detailsRev, details }]; }), true);
  return {
    h, tabId, snapshot: () => view, reload: () => reload(), sync,
    subscribe: (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    conflictSource: (held: LocalTrainingSession) => sourceFor(h.userId, tabId, held.session, view.sessions ?? undefined, held.blocked),
    start: (kind: SessionKind, tz: string, title: string | null) =>
      starts(() => client.startTrainingSession(h, { kind, origin: "web", tz, title, startedAt: new Date().toISOString() }, opts())),
    /** `planDate` is the date of the program it is the workout of. */
    /** `made` is told when this session was started, and not when another one was in the way. */
    startRoutine: (tz: string, title: string, exercises: readonly string[], bodyweight = false, planDate: string | null = null, made?: () => void) => {
      const startedAt = new Date().toISOString();
      const sets = exercises.map((exercise) => ({ type: "set_add" as const, at: startedAt, setId: crypto.randomUUID(),
        exercise, ...(bodyweight ? { fields: { bodyweight: true } } : {}) }));
      return starts(async () => {
        const { session } = await client.startTrainingSession(h, { kind: "lift", origin: "web", tz, title, startedAt }, opts(), () => sets);
        if (planDate !== null) keepPlanDate(h, session.id, planDate);
        made?.();
      });
    },
    /** `made` hears the new session's id; it is saved only when no refusal comes back. */
    logDistance: ({ kind, startedAt, endedAt, tz, details }: DistanceEntry, made?: (id: string) => void) => finishPast(kind, startedAt, endedAt, tz, details, made),
    logRun: ({ startedAt, endedAt, tz, details }: RunEntry) => finishPast("run", startedAt, endedAt, tz, details),
    change: (id: string, build: (s: TrainingSession, tapped: Date) => TimedOp[]) => {
      const t = new Date(); return oneThenSync(() => client.recordTrainingOps(h, id, (s) => build(s, t).map(at(t)), opts()), false, id);
    },
    end: (id: string, op: EndOp | ((s: TrainingSession) => EndOp)) => {
      const t = new Date(); return ends(id, () => client.recordTrainingOps(h, id, (s) => [at(t)(typeof op === "function" ? op(s) : op)], opts()));
    },
    open: (id: string): Promise<Refusal> => {
      if (!view.sessions?.some((s) => s.session.id === id)) return one(() => client.openTrainingSession(h, id, opts()), id);
      void client.openTrainingSession(h, id, opts()).then(() => reload(), () => undefined); return Promise.resolve(null);
    },
    refreshSession: (id: string): Promise<void> => refreshing.get(id) ?? (() => {
      const job = (async () => {
        try { await sync(false); if (!isCurrent(h)) return; await client.openTrainingSession(h, id, opts()); await reload(); }
        catch { /* offline or gone */ }
      })().finally(() => { refreshing.delete(id); });
      refreshing.set(id, job); return job;
    })(),
    resolveDistanceConflict: (id: string, opId: string, choice: "keep_theirs" | "use_mine", mineM?: number | null): Promise<Refusal> => {
      if (choice === "keep_theirs") return one(() => client.resolveTrainingDistanceConflict(h, id, opId, opts()), id);
      const t = new Date();
      return oneThenSync(async () => {
        await client.recordTrainingOps(h, id, (s) => [at(t)({ type: "details", baseRev: s.detailsRev, patch: { distanceM: mineM ?? null } })], opts());
        await client.resolveTrainingDistanceConflict(h, id, opId, opts());
      }, false, id);
    },
    dismissConflict: (id: string, opId: string) => one(() => client.dismissTrainingConflict(h, id, opId, opts()), id),
    dismissEnded: (id: string) => {
      const m = { ...view.endedMeta }; delete m[id]; set({ ended: view.ended.filter((x) => x !== id), endedMeta: m });
    },
    remove: (id: string) => ends(id, () => client.dismissTrainingSession(h, id, opts())),
    discardUnreadable: (id: string) => ends(id, async () => { await client.discardUnreadableSession(h, id, opts()); set({ unreadable: null }); }),
  };
}
