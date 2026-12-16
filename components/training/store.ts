/**
 * What the training screens of one signed-in account show, and the only way they change it. A change
 * is stored on this phone first (lib/training/sessions-client.ts), shown, and sent after that, so no
 * tap waits for the network.
 *
 * - Every change goes through one chain. One action is one write, whatever it is made of, at the time of
 *   the tap: a slow phone moves neither a set nor the rest after it.
 * - The client is handed in (`TrainingArea` loads it on demand): an import of its values here would ship it twice.
 * - The store belongs to one account handle. Once that account is gone it shows nothing new and its
 *   writes are refused by the client.
 * - A live session that ends without a tap here ended on another device, and is told (`ended`).
 * - After a run of `drainTrainingSessions` the local copy is read again: the run itself returns nothing.
 */
import { AccountChanged, isCurrent, type AccountHandle } from "@/lib/device/account";
import { refusalMessage, type ConflictSource } from "@/lib/training/messages";
import type { TrainingConflict } from "@/lib/training/local-entries";
import type { SessionDetails, SessionKind, TrainingSession, TrainingSummary } from "@/lib/training/schema";
import type { LocalTrainingSession, TimedOpInput } from "@/lib/training/sessions-client";
import { TrainingRefused } from "@/lib/training/shared";
import { currentTabId, isAnotherTabTag, wasTouchedByOtherTab } from "@/lib/training/tab-lock";

export type TrainingClient = typeof import("@/lib/training/sessions-client");

export type EndedMeta = {
  source: ConflictSource;
  hadConflict: boolean;
};

export type DistanceConflict = {
  opId: string;
  mineM: number | null;
  theirsM: number | null;
  code: string;
};

export type TrainingView = {
  /** Null until this phone's own copy was read. */
  sessions: LocalTrainingSession[] | null;
  /** This phone's storage could not be read. */
  unavailable: boolean;
  /** Whether the server answered the last time it was asked; null before the first answer. */
  reached: boolean | null;
  /** A live session the server cannot read. */
  unreadable: string | null;
  recent: TrainingSummary[];
  /** Sessions that were live here and ended elsewhere, until the person has seen it. */
  ended: string[];
  /** Metadata for each id in `ended`: whether another tab on this device ended it, and whether it had unresolved conflicts. */
  endedMeta: Record<string, EndedMeta>;
};
/** Why a change was not made, or null when it was. */
export type Refusal = { code: string; message: string } | null;
export type TimedOp = TimedOpInput;
export type RunEntry = { startedAt: Date; endedAt: Date; tz: string; details: Partial<SessionDetails> };
/** What is recorded with a time and a distance: everything but a lift. */
export type DistanceKind = Exclude<SessionKind, "lift">;
export type DistanceEntry = { kind: DistanceKind; startedAt: Date; endedAt: Date; tz: string; details: Partial<SessionDetails> };

export const isLive = (s: TrainingSession) => s.status === "active" || s.status === "paused";
const waits = (s: LocalTrainingSession) => isLive(s.session) && s.blocked === "active_session";

/** Extracts the first conflicting run/ride distance edit so the person can choose which distance stands. */
export function distanceConflictOf(
  session: Pick<TrainingSession, "kind" | "details">,
  conflicts: readonly TrainingConflict[],
): DistanceConflict | null {
  if (session.kind === "lift") return null;
  for (const conflict of conflicts) {
    if (conflict.code !== "stale" && conflict.code !== "already_finished") continue;
    const { op } = conflict;
    const mineM = op.type === "details" ? op.patch.distanceM
      : op.type === "finish" ? op.details?.distanceM : undefined;
    if (mineM === undefined) continue;
    if (mineM === session.details.distanceM) continue;
    return { opId: op.opId, mineM, theirsM: session.details.distanceM, code: conflict.code };
  }
  return null;
}

function sourceFor(
  userId: string,
  tabId: string,
  session?: TrainingSession,
  allSessions?: readonly LocalTrainingSession[],
  blocked?: string | null,
): ConflictSource {
  if (blocked === "active_session") {
    if (wasTouchedByOtherTab(userId, undefined, { action: "start", myTabId: tabId })) return "other_tab";
    const otherLive = (allSessions ?? []).find((s) => isLive(s.session) && s.session.id !== session?.id);
    if (otherLive?.session.history.some((h) => isAnotherTabTag(h.op.device, tabId))) return "other_tab";
    return "other_device";
  }
  if (session) {
    if (wasTouchedByOtherTab(userId, session.id, { myTabId: tabId })) return "other_tab";
    if (session.history.some((h) => isAnotherTabTag(h.op.device, tabId))) return "other_tab";
  }
  return "other_device";
}

export type TrainingStore = ReturnType<typeof createTrainingStore>;

export function createTrainingStore(h: AccountHandle, client: TrainingClient, tabId: string = currentTabId()) {
  let view: TrainingView = { sessions: null, unavailable: false, reached: null,
    unreadable: null, recent: [], ended: [], endedMeta: {} };
  const listeners = new Set<() => void>();
  let chain: Promise<unknown> = Promise.resolve();
  let running: Promise<void> | null = null;
  let wanted: "nothing" | "send" | "send and read" = "nothing";
  const refreshing = new Map<string, Promise<void>>();
  let reads = 0;
  let shown = 0;
  /** The live sessions as last shown, and those this screen is ending itself. */
  let live = new Set<string>();
  let liveWithConflicts = new Set<string>();
  const ending = new Set<string>();
  const clientOpts = () => ({ tabId });

  const set = (patch: Partial<TrainingView>) => {
    if (!isCurrent(h)) return;
    view = { ...view, ...patch };
    listeners.forEach((fn) => fn());
  };

  /** The sessions that have ended since the last time, less those ended here. */
  function endedElsewhere(sessions: LocalTrainingSession[]): { ids: string[]; meta: Record<string, EndedMeta> } {
    const before = live;
    const beforeConflicts = liveWithConflicts;
    live = new Set(sessions.filter((s) => isLive(s.session)).map((s) => s.session.id));
    liveWithConflicts = new Set(sessions.filter((s) => isLive(s.session) && s.conflicts.length > 0).map((s) => s.session.id));
    const ids = [...before].filter((id) => !live.has(id) && !ending.delete(id));
    const meta: Record<string, EndedMeta> = {};
    for (const id of ids) {
      const held = sessions.find((s) => s.session.id === id);
      const fromOtherTab = wasTouchedByOtherTab(h.userId, id, { myTabId: tabId })
        || Boolean(held?.session.history.some((entry) => isAnotherTabTag(entry.op.device, tabId)));
      meta[id] = {
        source: fromOtherTab ? "other_tab" : "other_device",
        hadConflict: beforeConflicts.has(id) || (held?.conflicts.length ?? 0) > 0,
      };
    }
    return { ids, meta };
  }

  /** Shows what this phone holds now, together with `news` from the server. */
  async function reload(news: Partial<TrainingView> = {}): Promise<void> {
    const read = ++reads;
    try {
      const sessions = await client.localTrainingSessions(h, clientOpts());
      if (read < shown) { set(news); return; } // a later read is on the screen already
      shown = read;
      const newlyEnded = endedElsewhere(sessions);
      const ended = [...new Set([...view.ended, ...newlyEnded.ids])];
      const endedMeta = { ...view.endedMeta, ...newlyEnded.meta };
      set({ ...news, sessions, unavailable: false, ended, endedMeta });
    } catch (e) {
      if (!(e instanceof AccountChanged)) set({ ...news, unavailable: true });
    }
  }

  async function askServer(): Promise<void> {
    const news = await client.openLiveTrainingSession(h, clientOpts()).then(
      ({ unreadable, recent }) => ({ reached: true, unreadable, recent }),
      (e: unknown) => (e instanceof AccountChanged ? {} : { reached: false }));
    await reload(news);
  }

  async function sendOnce(read: boolean): Promise<void> {
    await client.drainTrainingSessions(h, clientOpts());
    await reload();
    const alone = () => {
      const sessions = view.sessions ?? [];
      return sessions.some(waits) && !sessions.some((s) => isLive(s.session) && !waits(s));
    };
    // A start that waits for a session this phone does not know: fetch it, so it can be ended here.
    if (read || alone()) await askServer();
    // The other session has ended by now, so the one that waited can go up.
    if (alone() && view.reached && view.unreadable === null) {
      await client.drainTrainingSessions(h, clientOpts());
      await reload();
    }
  }

  /** Sends what is stored here; with `read` it also asks the server what else the account holds. */
  function sync(read = false): Promise<void> {
    if (read || wanted === "nothing") wanted = read ? "send and read" : "send";
    if (running !== null) return running;
    running = (async () => {
      try {
        while (wanted !== "nothing" && isCurrent(h)) {
          const now = wanted;
          wanted = "nothing";
          try { await sendOnce(now === "send and read"); } catch { /* the account is gone: then the loop ends */ }
        }
      } finally {
        running = null;
      }
      if (wanted !== "nothing" && isCurrent(h)) {
        return sync(wanted === "send and read");
      }
    })();
    return running;
  }

  /** One change after another. The message is for the person; what was not stored is not shown. */
  function one(work: () => Promise<unknown>, sessionId?: string): Promise<Refusal> {
    const result = chain.then(async (): Promise<Refusal> => {
      try {
        await work();
        await reload();
        return null;
      } catch (e) {
        await reload();
        if (e instanceof TrainingRefused) {
          const target = sessionId ? view.sessions?.find((s) => s.session.id === sessionId) : undefined;
          const src = sourceFor(h.userId, tabId, target?.session, view.sessions ?? undefined, target?.blocked);
          return { code: e.code, message: refusalMessage(e.code, src) };
        }
        if (e instanceof AccountChanged) return { code: "account", message: "You are signed in to another account now." };
        return { code: "failed", message: "That didn't work. Nothing was changed. Try again." };
      }
    });
    chain = result;
    return result;
  }
  const oneThenSync = async (work: () => Promise<unknown>, read = false, sessionId?: string): Promise<Refusal> => {
    const refusal = await one(work, sessionId);
    if (refusal === null) void sync(read);
    return refusal;
  };

  /** An end made here is not news from another device. It is marked before the write, so it never flashes. */
  async function ends(id: string, work: () => Promise<unknown>): Promise<Refusal> {
    ending.add(id);
    const refusal = await oneThenSync(work, true, id);
    if (refusal !== null) ending.delete(id);
    return refusal;
  }
  const at = (tapped: Date) => (op: TimedOp): TimedOp => ({ at: tapped.toISOString(), ...op });

  return {
    h,
    tabId,
    snapshot: () => view,
    subscribe: (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    reload: () => reload(),
    sync,
    conflictSource: (held: LocalTrainingSession): ConflictSource =>
      sourceFor(h.userId, tabId, held.session, view.sessions ?? undefined, held.blocked),

    start: (kind: SessionKind, tz: string, title: string | null) => {
      const startedAt = new Date().toISOString();
      return oneThenSync(() => client.startTrainingSession(h, { kind, origin: "web", tz, title, startedAt }, clientOpts()));
    },
    /** A lift from a routine or program day: its name, and one open set per exercise with no figures, all in the write of the start. */
    startRoutine: (tz: string, title: string, exercises: readonly string[], bodyweight = false) => {
      const startedAt = new Date().toISOString();
      const sets = exercises.map((exercise) => ({ type: "set_add" as const, at: startedAt, setId: crypto.randomUUID(),
        exercise, ...(bodyweight ? { fields: { bodyweight: true } } : {}) }));
      return oneThenSync(() => client.startTrainingSession(h, { kind: "lift", origin: "web", tz, title, startedAt }, clientOpts(), () => sets));
    },
    /** A run or ride that is over: both ends are the person's own. */
    logDistance: ({ kind, startedAt, endedAt, tz, details }: DistanceEntry) => oneThenSync(() => client.startTrainingSession(h,
      { kind, origin: "web", tz, startedAt: startedAt.toISOString() }, clientOpts(),
      (session) => [{ type: "finish", at: endedAt.toISOString(), baseRev: session.detailsRev, details }]), true),
    /** A run that is over: both ends are the person's own. */
    logRun: ({ startedAt, endedAt, tz, details }: RunEntry) => oneThenSync(() => client.startTrainingSession(h,
      { kind: "run", origin: "web", tz, startedAt: startedAt.toISOString() }, clientOpts(),
      (session) => [{ type: "finish", at: endedAt.toISOString(), baseRev: session.detailsRev, details }]), true),
    /** `build` sees the newest copy of the session and the time of the tap, and answers the changes to make, or none. */
    change: (id: string, build: (session: TrainingSession, tapped: Date) => TimedOp[]) => {
      const tapped = new Date();
      return oneThenSync(() => client.recordTrainingOps(h, id, (s) => build(s, tapped).map(at(tapped)), clientOpts()), false, id);
    },
    /** Finish and discard also change what the account lists, so they ask for it again. */
    end: (id: string, op: Extract<TimedOp, { type: "finish" | "discard" }>) => {
      const tapped = new Date();
      return ends(id, () => client.recordTrainingOps(h, id, () => [at(tapped)(op)], clientOpts()));
    },
    /**
     * Keeps a finished session of the account here, so it can be read and corrected. One that is here
     * already opens at once, and what another device changed in it follows when the account answers.
     */
    open: (id: string): Promise<Refusal> => {
      if (!view.sessions?.some((s) => s.session.id === id)) return one(() => client.openTrainingSession(h, id, clientOpts()), id);
      void client.openTrainingSession(h, id, clientOpts()).then(() => reload(), () => undefined);
      return Promise.resolve(null);
    },
    /** Refreshes an open finished session from the server after reconnect, flushing local queued edits first. */
    refreshSession: (id: string): Promise<void> => {
      const existing = refreshing.get(id);
      if (existing) return existing;
      const job = (async () => {
        try {
          await sync(false);
          if (!isCurrent(h)) return;
          await client.openTrainingSession(h, id, clientOpts());
          await reload();
        } catch {
          /* offline or gone: keep what is on screen */
        }
      })().finally(() => { refreshing.delete(id); });
      refreshing.set(id, job);
      return job;
    },
    /** Resolves a run/ride distance conflict by either keeping the account's value or writing the local distance on the latest rev, while preserving any other refused fields in the same op. */
    resolveDistanceConflict: (id: string, opId: string, choice: "keep_theirs" | "use_mine", mineM?: number | null): Promise<Refusal> => {
      if (choice === "keep_theirs") {
        return one(() => client.resolveTrainingDistanceConflict(h, id, opId, clientOpts()), id);
      }
      const tapped = new Date();
      return oneThenSync(async () => {
        await client.recordTrainingOps(h, id, (s) => [at(tapped)({
          type: "details",
          baseRev: s.detailsRev,
          patch: { distanceM: mineM ?? null },
        })], clientOpts());
        await client.resolveTrainingDistanceConflict(h, id, opId, clientOpts());
      }, false, id);
    },
    dismissConflict: (id: string, opId: string) => one(() => client.dismissTrainingConflict(h, id, opId, clientOpts()), id),
    dismissEnded: (id: string) => {
      const nextMeta = { ...view.endedMeta };
      delete nextMeta[id];
      set({ ended: view.ended.filter((x) => x !== id), endedMeta: nextMeta });
    },
    remove: (id: string) => ends(id, () => client.dismissTrainingSession(h, id, clientOpts())),
    /** Needs a connection: there is no readable copy to change here. */
    discardUnreadable: (id: string) => ends(id, async () => {
      await client.discardUnreadableSession(h, id, clientOpts());
      set({ unreadable: null });
    }),
  };
}
