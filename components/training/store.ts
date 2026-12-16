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
import { refusalMessage } from "@/lib/training/messages";
import type { SessionDetails, SessionKind, TrainingSession, TrainingSummary } from "@/lib/training/schema";
import type { LocalTrainingSession, TimedOpInput } from "@/lib/training/sessions-client";
import { TrainingRefused } from "@/lib/training/shared";

export type TrainingClient = typeof import("@/lib/training/sessions-client");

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
  /** Sessions that were live here and ended on another device, until the person has seen it. */
  ended: string[];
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

export type TrainingStore = ReturnType<typeof createTrainingStore>;

export function createTrainingStore(h: AccountHandle, client: TrainingClient) {
  let view: TrainingView = { sessions: null, unavailable: false, reached: null,
    unreadable: null, recent: [], ended: [] };
  const listeners = new Set<() => void>();
  let chain: Promise<unknown> = Promise.resolve();
  let running: Promise<void> | null = null;
  let wanted: "nothing" | "send" | "send and read" = "nothing";
  let reads = 0;
  let shown = 0;
  /** The live sessions as last shown, and those this screen is ending itself. */
  let live = new Set<string>();
  const ending = new Set<string>();

  const set = (patch: Partial<TrainingView>) => {
    if (!isCurrent(h)) return;
    view = { ...view, ...patch };
    listeners.forEach((fn) => fn());
  };

  /** The sessions that have ended since the last time, less those ended here. */
  function endedElsewhere(sessions: LocalTrainingSession[]): string[] {
    const before = live;
    live = new Set(sessions.filter((s) => isLive(s.session)).map((s) => s.session.id));
    return [...before].filter((id) => !live.has(id) && !ending.delete(id));
  }

  /** Shows what this phone holds now, together with `news` from the server. */
  async function reload(news: Partial<TrainingView> = {}): Promise<void> {
    const read = ++reads;
    try {
      const sessions = await client.localTrainingSessions(h);
      if (read < shown) { set(news); return; } // a later read is on the screen already
      shown = read;
      set({ ...news, sessions, unavailable: false, ended: [...view.ended, ...endedElsewhere(sessions)] });
    } catch (e) {
      if (!(e instanceof AccountChanged)) set({ ...news, unavailable: true });
    }
  }

  async function askServer(): Promise<void> {
    const news = await client.openLiveTrainingSession(h).then(
      ({ unreadable, recent }) => ({ reached: true, unreadable, recent }),
      (e: unknown) => (e instanceof AccountChanged ? {} : { reached: false }));
    await reload(news);
  }

  async function sendOnce(read: boolean): Promise<void> {
    await client.drainTrainingSessions(h);
    await reload();
    const alone = () => {
      const sessions = view.sessions ?? [];
      return sessions.some(waits) && !sessions.some((s) => isLive(s.session) && !waits(s));
    };
    // A start that waits for a session this phone does not know: fetch it, so it can be ended here.
    if (read || alone()) await askServer();
    // The other session has ended by now, so the one that waited can go up.
    if (alone() && view.reached && view.unreadable === null) {
      await client.drainTrainingSessions(h);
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
        try { await sendOnce(now === "send and read"); } catch { /* the account is gone: then the loop ends */ }
      }
    })().finally(() => { running = null; });
    return running;
  }

  /** One change after another. The message is for the person; what was not stored is not shown. */
  function one(work: () => Promise<unknown>): Promise<Refusal> {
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
  const oneThenSync = async (work: () => Promise<unknown>, read = false): Promise<Refusal> => {
    const refusal = await one(work);
    if (refusal === null) void sync(read);
    return refusal;
  };

  /** An end made here is not news from another device. It is marked before the write, so it never flashes. */
  async function ends(id: string, work: () => Promise<unknown>): Promise<Refusal> {
    ending.add(id);
    const refusal = await oneThenSync(work, true);
    if (refusal !== null) ending.delete(id);
    return refusal;
  }
  const at = (tapped: Date) => (op: TimedOp): TimedOp => ({ at: tapped.toISOString(), ...op });

  return {
    h,
    snapshot: () => view,
    subscribe: (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    reload: () => reload(),
    sync,

    start: (kind: SessionKind, tz: string, title: string | null) => {
      const startedAt = new Date().toISOString();
      return oneThenSync(() => client.startTrainingSession(h, { kind, origin: "web", tz, title, startedAt }));
    },
    /** A lift from a routine or program day: its name, and one open set per exercise with no figures, all in the write of the start. */
    startRoutine: (tz: string, title: string, exercises: readonly string[], bodyweight = false) => {
      const startedAt = new Date().toISOString();
      const sets = exercises.map((exercise) => ({ type: "set_add" as const, at: startedAt, setId: crypto.randomUUID(),
        exercise, ...(bodyweight ? { fields: { bodyweight: true } } : {}) }));
      return oneThenSync(() => client.startTrainingSession(h, { kind: "lift", origin: "web", tz, title, startedAt }, {}, () => sets));
    },
    /** A run or ride that is over: both ends are the person's own. */
    logDistance: ({ kind, startedAt, endedAt, tz, details }: DistanceEntry) => oneThenSync(() => client.startTrainingSession(h,
      { kind, origin: "web", tz, startedAt: startedAt.toISOString() }, {},
      (session) => [{ type: "finish", at: endedAt.toISOString(), baseRev: session.detailsRev, details }]), true),
    /** A run that is over: both ends are the person's own. */
    logRun: ({ startedAt, endedAt, tz, details }: RunEntry) => oneThenSync(() => client.startTrainingSession(h,
      { kind: "run", origin: "web", tz, startedAt: startedAt.toISOString() }, {},
      (session) => [{ type: "finish", at: endedAt.toISOString(), baseRev: session.detailsRev, details }]), true),
    /** `build` sees the newest copy of the session and the time of the tap, and answers the changes to make, or none. */
    change: (id: string, build: (session: TrainingSession, tapped: Date) => TimedOp[]) => {
      const tapped = new Date();
      return oneThenSync(() => client.recordTrainingOps(h, id, (s) => build(s, tapped).map(at(tapped))));
    },
    /** Finish and discard also change what the account lists, so they ask for it again. */
    end: (id: string, op: Extract<TimedOp, { type: "finish" | "discard" }>) => {
      const tapped = new Date();
      return ends(id, () => client.recordTrainingOps(h, id, () => [at(tapped)(op)]));
    },
    /**
     * Keeps a finished session of the account here, so it can be read and corrected. One that is here
     * already opens at once, and what another device changed in it follows when the account answers.
     */
    open: (id: string): Promise<Refusal> => {
      if (!view.sessions?.some((s) => s.session.id === id)) return one(() => client.openTrainingSession(h, id));
      void client.openTrainingSession(h, id).then(() => reload(), () => undefined);
      return Promise.resolve(null);
    },
    dismissConflict: (id: string, opId: string) => one(() => client.dismissTrainingConflict(h, id, opId)),
    dismissEnded: (id: string) => set({ ended: view.ended.filter((x) => x !== id) }),
    remove: (id: string) => ends(id, () => client.dismissTrainingSession(h, id)),
    /** Needs a connection: there is no readable copy to change here. */
    discardUnreadable: (id: string) => ends(id, async () => {
      await client.discardUnreadableSession(h, id);
      set({ unreadable: null });
    }),
  };
}
