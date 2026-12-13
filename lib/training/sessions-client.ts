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
import { HttpStatusError } from "@/lib/health/cached-read";
import {
  changeEntries, changeEntry, emptyEntry, MALFORMED, readEntries, withLock, withoutRefused,
  type Entry, type TrainingConflict,
} from "@/lib/training/local-entries";
import {
  MAX_OPS_PER_REQUEST, MAX_REQUEST_BYTES, trainingOpSchema, trainingStartSchema,
  type TrainingOp, type TrainingSession, type TrainingStart, type TrainingSummary,
} from "@/lib/training/schema";
import { applyOp, startSession } from "@/lib/training/session";

export { TRAINING_SESSIONS_KEY, type TrainingConflict } from "@/lib/training/local-entries";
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
};

type Without<T, K extends string> = T extends unknown ? Omit<T, K> : never;
/** What a screen says happened; the id and the time are added here. */
export type TrainingOpInput = Without<TrainingOp, "opId" | "at">;
export type TrainingClientOptions = { fetchImpl?: typeof fetch; now?: () => Date };

/** The change is not possible on this device's copy. Nothing was stored. */
export class TrainingRefused extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = "TrainingRefused"; }
}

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
  return e.queue.reduce((s, op) => applyOp(s, op, now).session ?? s, first);
}

function viewOf(e: Entry, now: Date): LocalTrainingSession {
  const sync = e.conflicts.length > 0 || e.blocked !== null ? "conflict"
    : e.start !== null || e.queue.length > 0 ? "pending" : "synced";
  return { session: sessionOf(e, now), sync, conflicts: e.conflicts, blocked: e.blocked };
}

/** Every session this device holds: the live one, unsent ones, and those ended since the last start. */
export async function localTrainingSessions(h: AccountHandle, opts: TrainingClientOptions = {}):
    Promise<LocalTrainingSession[]> {
  const entries = await withLock(() => readEntries(h));
  return entries.map((e) => viewOf(e, clock(opts)));
}

/**
 * Starts a session on this device, signal or not. Refused (`active_session`) while this device
 * holds a live one. A live session only the server knows about shows up as `blocked` after the drain.
 */
export async function startTrainingSession(h: AccountHandle,
  input: Omit<TrainingStart, "id" | "startedAt"> & { startedAt?: string }, opts: TrainingClientOptions = {}):
    Promise<LocalTrainingSession> {
  const now = clock(opts);
  const start = trainingStartSchema.parse({ startedAt: now.toISOString(), ...input, id: crypto.randomUUID() });
  return changeEntries(h, (entries) => {
    if (entries.some((e) => isLive(sessionOf(e, now)))) {
      throw new TrainingRefused("active_session", "Another session is in progress.");
    }
    const entry = emptyEntry(start.id, start);
    return { entries: [...entries.filter((e) => !settled(e)), entry], result: viewOf(entry, now) };
  });
}

/** Records one change on this device. Call `drainTrainingSessions` after it to send it. */
export async function recordTrainingOp(h: AccountHandle, sessionId: string,
  input: TrainingOpInput & { at?: string }, opts: TrainingClientOptions = {}): Promise<LocalTrainingSession> {
  const now = clock(opts);
  const op = trainingOpSchema.parse({ at: now.toISOString(), ...input, opId: crypto.randomUUID() });
  return changeEntries(h, (entries) => {
    const entry = entries.find((e) => e.id === sessionId);
    if (!entry) throw new TrainingRefused("not_found", "This session is not on this device.");
    const { rejection } = applyOp(sessionOf(entry, now), op, now);
    if (rejection) throw new TrainingRefused(rejection.code, rejection.message);
    const next = { ...entry, queue: [...entry.queue, op] };
    return { entries: entries.map((e) => (e === entry ? next : e)), result: viewOf(next, now) };
  });
}

/** The person has seen a refused change. The server's value stands. */
export function dismissTrainingConflict(h: AccountHandle, sessionId: string, opId: string): Promise<void> {
  return changeEntry(h, sessionId, (e) => ({ ...e, conflicts: e.conflicts.filter((c) => c.op.opId !== opId) }));
}

/**
 * Takes a session that takes nothing more (`TERMINAL`), or one this device cannot read (`malformed`),
 * off this device with what is left of it here, so a new one can start. Refused for any other session:
 * its changes can still go through.
 */
export function dismissTrainingSession(h: AccountHandle, sessionId: string): Promise<void> {
  return changeEntries(h, (entries) => {
    if (entries.some((e) => e.id === sessionId && ![...TERMINAL, MALFORMED].includes(e.blocked ?? ""))) {
      throw new TrainingRefused("not_dismissible", "This session can still be changed. Finish or discard it.");
    }
    return { entries: entries.filter((e) => e.id !== sessionId), result: undefined };
  });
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
  throw new HttpStatusError(res.status, typeof answer?.error === "string" ? answer.error : null);
}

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
 * under way: that answer does not know it yet. Rejects when the server cannot be reached.
 */
export async function openLiveTrainingSession(h: AccountHandle, opts: TrainingClientOptions = {}):
    Promise<LiveTraining> {
  const asked = new Map((await withLock(() => readEntries(h))).map((e) => [e.id, JSON.stringify(e)]));
  const { active, unreadable, recent } = await call<{ active: TrainingSession | null; unreadable: string | null;
    recent: TrainingSummary[] }>(h, ENDPOINT, undefined, opts);
  return changeEntries<LiveTraining>(h, (entries) => {
    const kept = entries.filter((e) => e.id === active?.id || e.id === unreadable || e.queue.length > 0
      || e.conflicts.length > 0 || e.base === null || !isLive(e.base) || asked.get(e.id) !== JSON.stringify(e));
    if (active === null) return { entries: kept, result: { live: null, unreadable, recent } };
    const known = kept.find((e) => e.id === active.id)
      ?? emptyEntry(active.id, null);
    const entry = rebased(known, active);
    return { entries: [...kept.filter((e) => e !== known), entry],
      result: { live: viewOf(entry, clock(opts)), unreadable, recent } };
  });
}

/**
 * Discards the live session the server cannot read, so a new one can start. It needs a connection,
 * and what this device still held of that session goes with it.
 */
export async function discardUnreadableSession(h: AccountHandle, sessionId: string, opts: TrainingClientOptions = {}):
    Promise<void> {
  const op = trainingOpSchema.parse({ opId: crypto.randomUUID(), at: clock(opts).toISOString(), type: "discard" });
  await call(h, `${ENDPOINT}/${sessionId}/ops`, { ops: [op] }, opts);
  await changeEntries(h, (entries) => ({ entries: entries.filter((e) => e.id !== sessionId), result: undefined }));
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
  });
}

/** A refusal the server will repeat for ever. Anything else (no signal, 401, 429, 5xx) is retried. */
function isFinal(e: unknown): e is HttpStatusError {
  return e instanceof HttpStatusError && e.code !== null && [404, 409, 422].includes(e.status);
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
    const entry = (await withLock(() => readEntries(h))).find((e) => e.id === id);
    if (!entry || (entry.queue.length === 0 && (TERMINAL.includes(entry.blocked ?? "") || (entry.start === null && !entry.refresh)))) return;
    const ops = nextBatch(entry);
    try {
      if (entry.start === null && entry.refresh) {
        const { session } = await call<{ session: TrainingSession }>(h, `${ENDPOINT}/${id}`, undefined, opts);
        await changeEntry(h, id, (e) => rebased(e, session));
        continue;
      }
      const { session, applied } = entry.start !== null
        ? await call<{ session: TrainingSession; applied: number }>(h, ENDPOINT, { start: entry.start, ops }, opts)
        : await call<{ session: TrainingSession; applied: number }>(h, `${ENDPOINT}/${id}/ops`, { ops }, opts);
      if (entry.start === null && applied === 0) throw new Error("the server took nothing and gave no reason");
      const taken = new Set(ops.slice(0, applied).map((o) => o.opId));
      await changeEntry(h, id, (e) => ({ ...rebased(e, session), queue: e.queue.filter((o) => !taken.has(o.opId)),
        conflicts: [...e.conflicts, ...leftOut(session, e.queue.filter((o) => taken.has(o.opId)))] }));
    } catch (e) {
      if (!isFinal(e)) throw e;
      const code = e.code as string;
      // It had the session a moment ago and has not now: the start goes up again on the next sync.
      if (code === MISSING && entry.start !== null) throw e;
      if (TERMINAL.includes(code) && (entry.start !== null || code !== "workout_taken")) {
        return changeEntry(h, id, (now) => ({ ...now, blocked: code, refresh: false, queue: [],
          conflicts: [...now.conflicts, ...now.queue.map((op) => ({ op, code }))] }));
      }
      // Nothing was refused for what it says, so it stays queued: a discard among it gets through.
      if (entry.start !== null || code === "unreadable") {
        // Another tab may have got it through since: then this answer is about nothing that is left.
        const open = (now: Entry) => (entry.start !== null ? now.start !== null
          : entry.refresh ? now.refresh : now.queue.some((op) => op.opId === ops[0].opId));
        return changeEntry(h, id, (now) => (open(now) ? { ...now, blocked: code, refresh: false } : now));
      }
      if (entry.refresh) throw e;
      await changeEntry(h, id, (now) => withoutRefused(now, ops[0], code));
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
    for (const { id } of await withLock(() => readEntries(h))) {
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
