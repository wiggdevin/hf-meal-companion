/**
 * What the training screens of one signed-in account show, and the only way they change it. A change
 * is stored on this phone first (lib/training/sessions-client.ts), shown, and sent after that, so no
 * tap waits for the network.
 *
 * - Every change goes through one chain and is written on the copy read just before it. Two quick taps
 *   can then never name the same revision.
 * - The store belongs to one account handle. Once that account is gone it shows nothing new and its
 *   writes are refused by the client.
 * - After a run of `drainTrainingSessions` the local copy is read again: the run itself returns nothing.
 */
import { AccountChanged, isCurrent, type AccountHandle } from "@/lib/device/account";
import type { SessionDetails, TrainingSession, TrainingSummary } from "@/lib/training/schema";
import {
  discardUnreadableSession, dismissTrainingConflict, dismissTrainingSession, drainTrainingSessions,
  localTrainingSessions, openLiveTrainingSession, openTrainingSession, recordTrainingOp, startTrainingSession,
  TrainingRefused, type LocalTrainingSession, type TrainingOpInput,
} from "@/lib/training/sessions-client";
import { refusalMessage } from "@/lib/training/messages";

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
};
/** Why a change was not made, or null when it was. */
export type Refusal = { code: string; message: string } | null;
export type TimedOp = TrainingOpInput & { at?: string };
export type RunEntry = { startedAt: Date; endedAt: Date; tz: string; details: Partial<SessionDetails> };

export const isLive = (s: TrainingSession) => s.status === "active" || s.status === "paused";
const waits = (s: LocalTrainingSession) => isLive(s.session) && s.blocked === "active_session";

export type TrainingStore = ReturnType<typeof createTrainingStore>;

export function createTrainingStore(h: AccountHandle) {
  let view: TrainingView = { sessions: null, unavailable: false, reached: null, unreadable: null, recent: [] };
  const listeners = new Set<() => void>();
  let chain: Promise<unknown> = Promise.resolve();
  let running: Promise<void> | null = null;
  let wanted: "nothing" | "send" | "send and read" = "nothing";
  let reads = 0;
  let shown = 0;

  const set = (patch: Partial<TrainingView>) => {
    if (!isCurrent(h)) return;
    view = { ...view, ...patch };
    listeners.forEach((fn) => fn());
  };

  async function reload(): Promise<void> {
    const read = ++reads;
    try {
      const sessions = await localTrainingSessions(h);
      if (read < shown) return; // a later read is on the screen already
      shown = read;
      set({ sessions, unavailable: false });
    } catch (e) {
      if (!(e instanceof AccountChanged)) set({ unavailable: true });
    }
  }

  async function askServer(): Promise<void> {
    try {
      const { unreadable, recent } = await openLiveTrainingSession(h);
      set({ reached: true, unreadable, recent });
    } catch (e) {
      if (!(e instanceof AccountChanged)) set({ reached: false });
    }
    await reload();
  }

  async function sendOnce(read: boolean): Promise<void> {
    await drainTrainingSessions(h);
    await reload();
    const alone = () => {
      const sessions = view.sessions ?? [];
      return sessions.some(waits) && !sessions.some((s) => isLive(s.session) && !waits(s));
    };
    // A start that waits for a session this phone does not know: fetch it, so it can be ended here.
    if (read || alone()) await askServer();
    // The other session has ended by now, so the one that waited can go up.
    if (alone() && view.reached && view.unreadable === null) {
      await drainTrainingSessions(h);
      await reload();
    }
  }

  /** Sends what is stored here; with `read` it also asks the server what else the account holds. */
  function sync(read = false): Promise<void> {
    if (read || wanted === "nothing") wanted = read ? "send and read" : "send";
    running ??= (async () => {
      while (wanted !== "nothing" && isCurrent(h)) {
        const now = wanted;
        wanted = "nothing";
        try { await sendOnce(now === "send and read"); } catch { /* the account is gone; the loop ends */ }
      }
    })().finally(() => { running = null; });
    return running;
  }

  /** One change after another. The message is for the person; what was not stored is not shown. */
  function one(work: () => Promise<void>): Promise<Refusal> {
    const result = chain.then(async (): Promise<Refusal> => {
      try {
        await work();
        await reload();
        return null;
      } catch (e) {
        await reload();
        if (e instanceof TrainingRefused) return { code: e.code, message: refusalMessage(e.code) };
        if (e instanceof AccountChanged) return { code: "account", message: "You are signed in to another account now." };
        return { code: "failed", message: "That didn't work. Nothing was changed. Try again." };
      }
    });
    chain = result;
    return result;
  }
  const oneThenSync = async (work: () => Promise<void>, read = false): Promise<Refusal> => {
    const refusal = await one(work);
    if (refusal === null) void sync(read);
    return refusal;
  };

  async function latest(id: string): Promise<TrainingSession> {
    const found = (await localTrainingSessions(h)).find((s) => s.session.id === id);
    if (!found) throw new TrainingRefused("not_found", "This session is not on this device.");
    return found.session;
  }

  return {
    h,
    snapshot: () => view,
    subscribe: (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    reload,
    sync,

    start: (kind: "lift" | "run", tz: string, title: string | null) => oneThenSync(async () => {
      await startTrainingSession(h, { kind, origin: "web", tz, title });
    }),
    /** A run that is over: both ends are the person's own. */
    logRun: ({ startedAt, endedAt, tz, details }: RunEntry) => oneThenSync(async () => {
      const { session } = await startTrainingSession(h,
        { kind: "run", origin: "web", tz, startedAt: startedAt.toISOString() });
      try {
        await recordTrainingOp(h, session.id,
          { type: "finish", at: endedAt.toISOString(), baseRev: session.detailsRev, details });
      } catch (e) {
        await recordTrainingOp(h, session.id, { type: "discard" });
        throw e;
      }
    }, true),
    /** `build` sees the newest copy of the session and answers the changes to make, or none. */
    change: (id: string, build: (session: TrainingSession, now: Date) => TimedOp[]) => oneThenSync(async () => {
      for (const op of build(await latest(id), new Date())) await recordTrainingOp(h, id, op);
    }),
    /** Finish and discard also change what the account lists, so they ask for it again. */
    end: (id: string, op: Extract<TimedOp, { type: "finish" | "discard" }>) => oneThenSync(async () => {
      await recordTrainingOp(h, id, op);
    }, true),
    /** Keeps a finished session of the account here, so it can be read and corrected. */
    open: (id: string) => one(async () => {
      if (!view.sessions?.some((s) => s.session.id === id)) await openTrainingSession(h, id);
    }),
    dismissConflict: (id: string, opId: string) => one(() => dismissTrainingConflict(h, id, opId)),
    remove: (id: string) => oneThenSync(() => dismissTrainingSession(h, id), true),
    /** Needs a connection: there is no readable copy to change here. */
    discardUnreadable: (id: string) => oneThenSync(async () => {
      await discardUnreadableSession(h, id);
      set({ unreadable: null });
    }, true),
  };
}
