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
 * refused it for good; a refused one moves to `conflicts` and stays there until it is dismissed. A
 * `finish` can be in both places: the session ends, and the details it carried are left out because
 * another device had changed them (code `stale`), or because they were written on top of details that
 * were refused (the code of that refusal).
 */
import {
  accountFetch, accountJson, rethrowAccountChanged, type AccountHandle,
} from "@/lib/device/account";
import { HttpStatusError } from "@/lib/health/cached-read";
import { getMeta, putMeta } from "@/lib/sync/idb";
import {
  MAX_OPS_PER_REQUEST, MAX_REQUEST_BYTES, trainingOpSchema, trainingStartSchema,
  type TrainingOp, type TrainingSession, type TrainingStart, type TrainingSummary,
} from "@/lib/training/schema";
import { applyOp, startSession } from "@/lib/training/session";

/** The `meta` key the local sessions live under. */
export const TRAINING_SESSIONS_KEY = "training_sessions";
const ENDPOINT = "/api/training/sessions";
const LOCK_NAME = "mc-training-sessions";
/** The server's copy of a session has ended and cannot be read. */
const ENDED = "unreadable_ended";

export type TrainingConflict = { op: TrainingOp; code: string };
type Entry = {
  id: string;
  /** Set until the server has the session. */
  start: TrainingStart | null;
  base: TrainingSession | null;
  queue: TrainingOp[];
  conflicts: TrainingConflict[];
  /**
   * Why nothing of this session goes through: `active_session` (its start waits for another live one)
   * or `unreadable` (the server cannot read its copy; a discard still works). These clear by themselves.
   * `unreadable_ended`: the server's copy has ended and cannot be read, so it takes nothing more. What
   * was queued is in `conflicts`; offer `dismissTrainingSession`.
   */
  blocked: string | null;
  /** The server refused something, so `base` must be read again before the next send. */
  refresh: boolean;
};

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

let chain: Promise<unknown> = Promise.resolve();
function withLocalChain<T>(work: () => Promise<T>): Promise<T> {
  const next = chain.then(work, work);
  chain = next.catch(() => undefined);
  return next;
}
/** One read-modify-write at a time, across tabs where the browser has Web Locks. */
function withLock<T>(work: () => Promise<T>): Promise<T> {
  const locks = (globalThis as { navigator?: { locks?: LockManager } }).navigator?.locks;
  if (!locks) return withLocalChain(work);
  return locks.request(LOCK_NAME, async () => withLocalChain(work)) as Promise<T>;
}

async function readEntries(h: AccountHandle): Promise<Entry[]> {
  const stored = await getMeta(h, TRAINING_SESSIONS_KEY);
  return Array.isArray(stored) ? stored as Entry[] : [];
}

/** A failed write rejects: a set the phone could not keep must not look saved. */
function changeEntries<T>(h: AccountHandle, change: (entries: Entry[]) => { entries: Entry[]; result: T }):
    Promise<T> {
  return withLock(async () => {
    const { entries, result } = change(await readEntries(h));
    await putMeta(h, TRAINING_SESSIONS_KEY, entries);
    return result;
  });
}

function changeEntry(h: AccountHandle, id: string, change: (e: Entry) => Entry): Promise<void> {
  return changeEntries(h, (entries) => ({ result: undefined,
    entries: entries.map((e) => (e.id === id ? change(e) : e)) }));
}

/**
 * An ended session the server has in full. It stays until the next start, so a person can correct
 * several sets in a row after finishing.
 */
function settled(e: Entry): boolean {
  return e.start === null && e.base !== null && !isLive(e.base)
    && e.queue.length === 0 && e.conflicts.length === 0;
}

function emptyEntry(id: string, start: TrainingStart | null): Entry {
  return { id, start, base: null, queue: [], conflicts: [], blocked: null, refresh: false };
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
 * Takes a session that ended in a form the server cannot read (`unreadable_ended`) off this device,
 * with what is left of it here, so a new one can start. Refused for any other session: its changes can
 * still go through.
 */
export function dismissTrainingSession(h: AccountHandle, sessionId: string): Promise<void> {
  return changeEntries(h, (entries) => {
    if (entries.some((e) => e.id === sessionId && e.blocked !== ENDED)) {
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

const carriesDetails = (op: TrainingOp) => op.type === "details" || (op.type === "finish" && op.details !== undefined);

/**
 * The entry without the operation the server refused. Later edits of the same thing were made on top of
 * it and go with it: the `baseRev` they name counts a change that never happened, and could match one
 * of another device. A later finish still ends the session, without the details it carried.
 */
function withoutRefused(e: Entry, refused: TrainingOp, code: string): Entry {
  const lost = e.queue.filter((op) => op.opId === refused.opId || ("setId" in refused
    ? "setId" in op && op.setId === refused.setId : carriesDetails(refused) && carriesDetails(op)));
  const queue = e.queue.flatMap((op): TrainingOp[] => (!lost.includes(op) ? [op]
    : op.type === "finish" && op.opId !== refused.opId ? [{ ...op, details: undefined, baseRev: undefined }] : []));
  return { ...e, refresh: true, queue, conflicts: [...e.conflicts, ...lost.map((op) => ({ op, code }))] };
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
    if (!entry || (entry.queue.length === 0 && (entry.blocked === ENDED || (entry.start === null && !entry.refresh)))) return;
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
      if (code === ENDED) {
        return changeEntry(h, id, (now) => ({ ...now, blocked: code, refresh: false, queue: [],
          conflicts: [...now.conflicts, ...now.queue.map((op) => ({ op, code }))] }));
      }
      // Nothing was refused for what it says, so it stays queued: a discard among it gets through.
      if (entry.start !== null || code === "unreadable") {
        return changeEntry(h, id, (now) => ({ ...now, blocked: code, refresh: false }));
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
