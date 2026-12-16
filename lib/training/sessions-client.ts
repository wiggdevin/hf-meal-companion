/**
 * The phone's half of a training session (JADOS 05a): every start and change is stored on this
 * device before any request, so it survives a reload, a killed app or no signal, and goes up when
 * the server can be reached.
 *
 * **Why not the sync outbox.** An outbox operation belongs to a synced `Entity`, and the server half
 * of that list is the body of the `apply_sync_op` SQL functions; a new entity means changing them and
 * the IndexedDB layout. The outbox also rebases whole rows, while a set needs its own `rev`. So this
 * follows lib/health/weigh-in-client.ts: one key in the account's `meta` store, one lock, and a
 * drain after every successful sync (lib/sync/post-sync.ts).
 *
 * An entry holds the server's last copy (`base`) and the operations it has not taken yet (`queue`).
 * What the person sees is the second replayed on the first with the same state machine the server
 * runs (lib/training/session.ts). An operation leaves the queue only when the server took it or
 * refused it for good; a refused one moves to `conflicts` and stays there until it is dismissed, and so
 * does what this version cannot read (lib/training/local-entries.ts keeps the entries). A
 * `finish` can be in both places: the session ends, and the details it carried are left out because
 * another device had changed them (code `stale`), or because they were written on top of details that
 * were refused (the code of that refusal).
 */
import {
  accountFetch, accountJson, rethrowAccountChanged, type AccountHandle,
} from "@/lib/device/account";
import {
  changeEntries, changeEntry, emptyEntry, MALFORMED, readEntries, withLock, withoutRefused,
  type Entry, type TrainingConflict,
} from "@/lib/training/local-entries";
import {
  MAX_OPS_PER_REQUEST, MAX_REQUEST_BYTES, trainingOpSchema, trainingStartSchema,
  type TrainingOp, type TrainingSession, type TrainingStart, type TrainingSummary,
} from "@/lib/training/schema";
import { applyOp, applyOps, startSession } from "@/lib/training/session";
import { TrainingRefused } from "@/lib/training/shared";
import { deviceTagForTab, recordTabActivity } from "@/lib/training/tab-lock";

export { TRAINING_SESSIONS_KEY, type TrainingConflict } from "@/lib/training/local-entries";
export { TrainingRefused };
const ENDPOINT = "/api/training/sessions";
/** The server has no such session, or not any more. `not_found` is a set that is missing. */
const MISSING = "session_not_found";
/**
 * Nothing of the session will ever go through: the server's copy has ended and cannot be read, it is
 * gone, or the workout of a session that ended before it was sent has no place to land.
 */
const TERMINAL = ["unreadable_ended", MISSING, "workout_taken"];

export type LocalTrainingSession = {
  session: TrainingSession;
  sync: "synced" | "pending" | "conflict";
  conflicts: TrainingConflict[];
  blocked: string | null;
  /**
   * What this phone recorded of it. It differs from `session` once nothing more goes through (`TERMINAL`):
   * the changes refused with that code are in here, so the person can read them before they are removed.
   */
  recorded: TrainingSession;
};

type Without<T, K extends string> = T extends unknown ? Omit<T, K> : never;
/** What a screen says happened; the id and the time are added here. */
export type TrainingOpInput = Without<TrainingOp, "opId" | "at">;
/** `at` is when the person did it; without it, the time it is stored. */
export type TimedOpInput = TrainingOpInput & { at?: string };
export type TrainingClientOptions = { fetchImpl?: typeof fetch; now?: () => Date; tabId?: string };

const clock = (opts: TrainingClientOptions) => opts.now?.() ?? new Date();
const isLive = (s: TrainingSession) => s.status === "active" || s.status === "paused";

/**
 * An ended session the server has in full. It stays until the next start, so a person can correct
 * several sets in a row after finishing.
 */
function settled(e: Entry): boolean {
  return e.start === null && e.base !== null && !isLive(e.base)
    && e.queue.length === 0 && e.conflicts.length === 0;
}

function sessionOf(e: Entry, now: Date): TrainingSession {
  const first = e.base ?? startSession(e.start as TrainingStart, now);
  // A queued operation the newer base no longer allows is the server's to refuse; it is skipped here.
  return replay(first, e.queue, now);
}

const replay = (s: TrainingSession, ops: TrainingOp[], now: Date): TrainingSession =>
  ops.reduce((on, op) => applyOp(on, op, now).session ?? on, s);

/** A refused operation is kept as it was stored, so it is checked before it is replayed. */
function recordedOf(e: Entry, session: TrainingSession, now: Date): TrainingSession {
  if (!TERMINAL.includes(e.blocked ?? "")) return session;
  return replay(session, e.conflicts.flatMap(({ op, code }) =>
    (code === e.blocked ? trainingOpSchema.safeParse(op).data ?? [] : [])), now);
}

function viewOf(e: Entry, now: Date): LocalTrainingSession {
  const sync = e.conflicts.length > 0 || e.blocked !== null ? "conflict"
    : e.start !== null || e.queue.length > 0 ? "pending" : "synced";
  const session = sessionOf(e, now);
  return { session, sync, conflicts: e.conflicts, blocked: e.blocked, recorded: recordedOf(e, session, now) };
}

/** Every session this device holds: the live one, unsent ones, and those ended since the last start. */
export async function localTrainingSessions(h: AccountHandle, opts: TrainingClientOptions = {}):
    Promise<LocalTrainingSession[]> {
  const entries = await withLock(() => readEntries(h), { userId: h.userId, tabId: opts.tabId, mode: "read" });
  return entries.map((e) => viewOf(e, clock(opts)));
}

/**
 * The entry with every operation of one action on top, or a refusal of them all: the caller stores the
 * answer in one write, so half an action is never kept.
 */
function withOps(entry: Entry, build: (session: TrainingSession) => TimedOpInput[], now: Date, tabId?: string): Entry {
  const session = sessionOf(entry, now);
  const device = deviceTagForTab(tabId);
  const ops = build(session).map((input) =>
    trainingOpSchema.parse({ at: now.toISOString(), device, ...input, opId: crypto.randomUUID() }));
  const { rejection } = applyOps(session, ops, now);
  if (rejection) throw new TrainingRefused(rejection.code, rejection.message);
  return { ...entry, queue: [...entry.queue, ...ops] };
}

/**
 * Starts a session on this device, signal or not. Refused (`active_session`) while this device
 * holds a live one. A live session only the server knows about shows up as `blocked` after the drain.
 * `build` answers what is stored with the start, in the same write: the finish of a run that is over.
 */
export async function startTrainingSession(h: AccountHandle,
  input: Omit<TrainingStart, "id" | "startedAt"> & { startedAt?: string }, opts: TrainingClientOptions = {},
  build: (session: TrainingSession) => TimedOpInput[] = () => []): Promise<LocalTrainingSession> {
  const now = clock(opts);
  const start = trainingStartSchema.parse({ startedAt: now.toISOString(), ...input, id: crypto.randomUUID() });
  const local = await changeEntries(h, (entries) => {
    if (entries.some((e) => isLive(sessionOf(e, now)))) {
      throw new TrainingRefused("active_session", "Another session is in progress.");
    }
    const entry = withOps(emptyEntry(start.id, start), build, now, opts.tabId);
    return { entries: [...entries.filter((e) => !settled(e)), entry], result: viewOf(entry, now) };
  }, opts.tabId);
  recordTabActivity({ userId: h.userId, sessionId: start.id,
    action: isLive(local.session) ? "start" : "end", tabId: opts.tabId });
  return local;
}

/**
 * Records one action on this device, however many operations it takes: all of them in one write, or none.
 * `build` sees the newest copy and answers the operations, or none when there is nothing to do. Call
 * `drainTrainingSessions` after it to send them.
 */
export async function recordTrainingOps(h: AccountHandle, sessionId: string,
  build: (session: TrainingSession) => TimedOpInput[], opts: TrainingClientOptions = {}): Promise<LocalTrainingSession> {
  let ended = false;
  const local = await changeEntries(h, (entries) => {
    const now = clock(opts);
    const entry = entries.find((e) => e.id === sessionId);
    if (!entry) throw new TrainingRefused("not_found", "This session is not on this device.");
    const wasLive = isLive(sessionOf(entry, now));
    const next = withOps(entry, build, now, opts.tabId);
    const view = viewOf(next, now);
    ended = wasLive && !isLive(view.session);
    return { entries: entries.map((e) => (e === entry ? next : e)), result: view };
  }, opts.tabId);
  recordTabActivity({ userId: h.userId, sessionId, action: ended ? "end" : "write", tabId: opts.tabId });
  return local;
}

/** Records one change on this device, at the time of the call. */
export async function recordTrainingOp(h: AccountHandle, sessionId: string, input: TimedOpInput,
  opts: TrainingClientOptions = {}): Promise<LocalTrainingSession> {
  const at = clock(opts).toISOString();
  return recordTrainingOps(h, sessionId, () => [{ at, ...input }], opts);
}

/** The person has seen a refused change. The server's value stands. */
export function dismissTrainingConflict(h: AccountHandle, sessionId: string, opId: string,
  opts: TrainingClientOptions = {}): Promise<void> {
  return changeEntry(h, sessionId, (e) => ({ ...e, conflicts: e.conflicts.filter((c) => c.op.opId !== opId) }), opts.tabId);
}

/**
 * Clears only `distanceM` from a conflicted `details` or `finish` op so any other refused fields
 * (such as `rpe`, `activeKcal`, `title`, `notes`, or edited times) bundled in the same op remain
 * visible and dismissible instead of being silently dropped.
 */
export function resolveTrainingDistanceConflict(h: AccountHandle, sessionId: string, opId: string,
  opts: TrainingClientOptions = {}): Promise<void> {
  return changeEntry(h, sessionId, (e) => ({
    ...e,
    conflicts: e.conflicts.flatMap((c): TrainingConflict[] => {
      if (c.op.opId !== opId) return [c];
      if (c.op.type === "details") {
        const rest = Object.fromEntries(
          Object.entries(c.op.patch).filter(([k, v]) => k !== "distanceM" && v !== undefined),
        );
        if (Object.keys(rest).length === 0) return [];
        return [{ ...c, op: { ...c.op, patch: rest as typeof c.op.patch } }];
      }
      if (c.op.type === "finish" && c.op.details !== undefined) {
        const rest = Object.fromEntries(
          Object.entries(c.op.details).filter(([k, v]) => k !== "distanceM" && v !== undefined),
        );
        if (Object.keys(rest).length === 0) return [];
        return [{ ...c, op: { ...c.op, details: rest as typeof c.op.details } }];
      }
      return [];
    }),
  }), opts.tabId);
}

/**
 * Takes a session that takes nothing more (`TERMINAL`), or one this device cannot read (`malformed`),
 * off this device with what is left of it here, so a new one can start. Refused for any other session:
 * its changes can still go through.
 */
export function dismissTrainingSession(h: AccountHandle, sessionId: string,
  opts: TrainingClientOptions = {}): Promise<void> {
  return changeEntries(h, (entries) => {
    if (entries.some((e) => e.id === sessionId && !isOver(e))) {
      throw new TrainingRefused("not_dismissible", "This session can still be changed. Finish or discard it.");
    }
    return { entries: entries.filter((e) => e.id !== sessionId), result: undefined };
  }, opts.tabId);
}

async function call<T>(h: AccountHandle, url: string, body: unknown, opts: TrainingClientOptions): Promise<T> {
  const init: RequestInit = body === undefined ? { cache: "no-store" }
    : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
  const res = await accountFetch(h, url, init, { budget: "commit", fetchImpl: opts.fetchImpl });
  if (res.ok) return accountJson<T>(h, res);
  const answer = await accountJson<{ error?: unknown } | null>(h, res).catch((e) => {
    rethrowAccountChanged(e);
    return null;
  });
  throw new NotDone(res.status, typeof answer?.error === "string" ? answer.error : null);
}

/** The answer of a server that did not do it, with its reason. */
class NotDone extends Error {
  constructor(readonly status: number, readonly code: string | null) { super(`request failed with ${status} (${code})`); }
}

/** Only `dismissTrainingSession` helps. */
const isOver = (e: Entry) => [...TERMINAL, MALFORMED].includes(e.blocked ?? "");

/** The server's copy, unless this device already holds a newer one (answers can cross). */
function rebased(e: Entry, session: TrainingSession): Entry {
  return { ...e, start: null, blocked: null, refresh: false,
    base: e.base !== null && e.base.rev > session.rev ? e.base : session };
}

export type LiveTraining = {
  live: LocalTrainingSession | null;
  /** The id of a live session the server cannot read: offer `discardUnreadableSession`. */
  unreadable: string | null;
  recent: TrainingSummary[];
};

/**
 * Reads the account's live session from the server and keeps it here, so this device can resume a
 * session another one started. Null when there is none. A session this device believed live, with
 * nothing left to send, ended elsewhere and is dropped, unless it changed here while the answer was
 * under way: that answer does not know it yet. One held here that the server can't read any more is
 * `blocked` (`unreadable`), also when nothing is left to send. Rejects when the server cannot be reached.
 */
export async function openLiveTrainingSession(h: AccountHandle, opts: TrainingClientOptions = {}):
    Promise<LiveTraining> {
  const beforeEntries = await withLock(() => readEntries(h), { userId: h.userId, tabId: opts.tabId, mode: "read" });
  const asked = new Map(beforeEntries.map((e) => [e.id, JSON.stringify(e)]));
  const { active, unreadable, recent } = await call<{ active: TrainingSession | null; unreadable: string | null;
    recent: TrainingSummary[] }>(h, ENDPOINT, undefined, opts);
  if (active === null && beforeEntries.length === 0) {
    return { live: null, unreadable, recent };
  }
  // A session this device still believes live while holding an unresolved conflict has nothing queued
  // to send, so a finish or discard made on another device must be fetched here to transition it out
  // of live instead of leaving it looking active.
  const staleLiveWithConflicts = beforeEntries.filter(
    (e) => e.base !== null && isLive(e.base) && e.id !== active?.id && e.id !== unreadable
      && e.queue.length === 0 && e.conflicts.length > 0,
  );
  const resolved = new Map<string, { session: TrainingSession } | { blocked: string }>();
  for (const stale of staleLiveWithConflicts) {
    try {
      const { session } = await call<{ session: TrainingSession }>(h, `${ENDPOINT}/${stale.id}`, undefined, opts);
      resolved.set(stale.id, { session });
    } catch (e) {
      rethrowAccountChanged(e);
      if (isFinal(e) && TERMINAL.includes(e.code as string)) resolved.set(stale.id, { blocked: e.code as string });
    }
  }
  return changeEntries<LiveTraining>(h, (entries) => {
    const kept = entries.filter((e) => e.id === active?.id || e.id === unreadable || e.queue.length > 0
      || e.conflicts.length > 0 || e.base === null || !isLive(e.base) || asked.get(e.id) !== JSON.stringify(e))
      .map((e) => {
        if (e.id === unreadable && !isOver(e)) return { ...e, blocked: "unreadable" };
        const update = asked.get(e.id) === JSON.stringify(e) ? resolved.get(e.id) : undefined;
        if (!update) return e;
        return "session" in update ? rebased(e, update.session) : { ...e, blocked: update.blocked, refresh: false };
      });
    if (active === null) return { entries: kept, result: { live: null, unreadable, recent } };
    const known = kept.find((e) => e.id === active.id)
      ?? emptyEntry(active.id, null);
    const entry = rebased(known, active);
    return { entries: [...kept.filter((e) => e !== known), entry],
      result: { live: viewOf(entry, clock(opts)), unreadable, recent } };
  }, opts.tabId);
}

/**
 * Discards the live session the server cannot read, so a new one can start. It needs a connection,
 * and what this device still held of that session goes with it, a copy that was finished here too: show
 * that first.
 */
export async function discardUnreadableSession(h: AccountHandle, sessionId: string, opts: TrainingClientOptions = {}):
    Promise<void> {
  const op = trainingOpSchema.parse({ opId: crypto.randomUUID(), at: clock(opts).toISOString(), type: "discard" });
  await call(h, `${ENDPOINT}/${sessionId}/ops`, { ops: [op] }, opts);
  await changeEntries(h, (entries) => ({ entries: entries.filter((e) => e.id !== sessionId), result: undefined }), opts.tabId).catch((e) => {
    rethrowAccountChanged(e);
    throw new TrainingRefused("not_cleared", "Discarded in the account, and still on this device.");
  });
}

/** Keeps a finished session here so it can be corrected, offline too. */
export async function openTrainingSession(h: AccountHandle, sessionId: string, opts: TrainingClientOptions = {}):
    Promise<LocalTrainingSession> {
  const { session } = await call<{ session: TrainingSession }>(h, `${ENDPOINT}/${sessionId}`, undefined, opts);
  return changeEntries(h, (entries) => {
    const known = entries.find((e) => e.id === sessionId)
      ?? emptyEntry(sessionId, null);
    const entry = rebased(known, session);
    return { entries: [...entries.filter((e) => e !== known), entry], result: viewOf(entry, clock(opts)) };
  }, opts.tabId);
}

/** A refusal the server will repeat for ever. Anything else (no signal, 401, 429, 5xx) is retried. */
function isFinal(e: unknown): e is NotDone {
  return e instanceof NotDone && e.code !== null && [404, 409, 422].includes(e.status);
}

const bytesOf = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;

/** The first queued operations that fit in one request, by number and by size. At least one. */
function nextBatch(entry: Entry): TrainingOp[] {
  let size = bytesOf(entry.start === null ? { ops: [] } : { start: entry.start, ops: [] });
  const over = entry.queue.findIndex((op, i) => {
    size += bytesOf(op) + 1; // and its comma
    return i > 0 && (i >= MAX_OPS_PER_REQUEST || size > MAX_REQUEST_BYTES);
  });
  return over === -1 ? entry.queue : entry.queue.slice(0, over);
}

/** Those of `taken` whose details the server left out; the history of the session says so. */
function leftOut(session: TrainingSession, taken: TrainingOp[]): TrainingConflict[] {
  const refused = new Map(session.history.map((h) => [h.op.opId, h.refused]));
  return taken.flatMap((op) => { const code = refused.get(op.opId); return code ? [{ op, code }] : []; });
}

/** Sends one entry until it has nothing left, or the server cannot be reached. */
async function sendEntry(h: AccountHandle, id: string, opts: TrainingClientOptions): Promise<void> {
  for (;;) {
    const entry = (await withLock(() => readEntries(h), { userId: h.userId, tabId: opts.tabId, mode: "read" })).find((e) => e.id === id);
    if (!entry || (entry.queue.length === 0 && (TERMINAL.includes(entry.blocked ?? "") || (entry.start === null && !entry.refresh)))) return;
    const ops = nextBatch(entry);
    try {
      if (entry.start === null && entry.refresh) {
        const { session } = await call<{ session: TrainingSession }>(h, `${ENDPOINT}/${id}`, undefined, opts);
        await changeEntry(h, id, (e) => rebased(e, session), opts.tabId);
        continue;
      }
      const { session, applied } = entry.start !== null
        ? await call<{ session: TrainingSession; applied: number }>(h, ENDPOINT, { start: entry.start, ops }, opts)
        : await call<{ session: TrainingSession; applied: number }>(h, `${ENDPOINT}/${id}/ops`, { ops }, opts);
      if (entry.start === null && applied === 0) throw new Error("the server took nothing and gave no reason");
      const taken = new Set(ops.slice(0, applied).map((o) => o.opId));
      await changeEntry(h, id, (e) => ({ ...rebased(e, session), queue: e.queue.filter((o) => !taken.has(o.opId)),
        conflicts: [...e.conflicts, ...leftOut(session, e.queue.filter((o) => taken.has(o.opId)))] }), opts.tabId);
    } catch (e) {
      if (!isFinal(e)) throw e;
      const code = e.code as string;
      // It had the session a moment ago and has not now: the start goes up again on the next sync.
      if (code === MISSING && entry.start !== null) throw e;
      if (TERMINAL.includes(code) && (entry.start !== null || code !== "workout_taken")) {
        return changeEntry(h, id, (now) => ({ ...now, blocked: code, refresh: false, queue: [],
          conflicts: [...now.conflicts, ...now.queue.map((op) => ({ op, code }))] }), opts.tabId);
      }
      // Nothing was refused for what it says, so it stays queued: a discard among it gets through.
      if (entry.start !== null || code === "unreadable") {
        // Another tab may have got it through since: then this answer is about nothing that is left.
        const open = (now: Entry) => (entry.start !== null ? now.start !== null
          : entry.refresh ? now.refresh : now.queue.some((op) => op.opId === ops[0].opId));
        return changeEntry(h, id, (now) => (open(now) ? { ...now, blocked: code, refresh: false } : now), opts.tabId);
      }
      if (entry.refresh) throw e;
      await changeEntry(h, id, (now) => withoutRefused(now, ops[0], code), opts.tabId);
    }
  }
}

const inFlight = new Map<string, Promise<void>>();

/**
 * Sends everything this device still holds, oldest session first. One run per account at a time: a
 * caller that arrives during a run gets a run of its own after it, so a set saved meanwhile is sent.
 * Never rejects for a server that cannot be reached; the changes stay for the next sync.
 */
export function drainTrainingSessions(h: AccountHandle, opts: TrainingClientOptions = {}): Promise<void> {
  const run = (inFlight.get(h.userId) ?? Promise.resolve()).catch(() => undefined).then(async () => {
    for (const { id } of await withLock(() => readEntries(h), { userId: h.userId, tabId: opts.tabId, mode: "read" })) {
      try {
        await sendEntry(h, id, opts);
      } catch (e) {
        rethrowAccountChanged(e); // the next session may still get through
      }
    }
  });
  inFlight.set(h.userId, run);
  return run.finally(() => { if (inFlight.get(h.userId) === run) inFlight.delete(h.userId); });
}
