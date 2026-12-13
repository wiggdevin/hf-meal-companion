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
 * refused it for good; a refused one moves to `conflicts` and stays there until it is dismissed.
 */
import {
  accountFetch, accountJson, rethrowAccountChanged, type AccountHandle,
} from "@/lib/device/account";
import { HttpStatusError } from "@/lib/health/cached-read";
import { getMeta, putMeta } from "@/lib/sync/idb";
import {
  MAX_OPS_PER_REQUEST, trainingOpSchema, trainingStartSchema,
  type TrainingOp, type TrainingSession, type TrainingStart, type TrainingSummary,
} from "@/lib/training/schema";
import { applyOp, startSession } from "@/lib/training/session";

/** The `meta` key the local sessions live under. */
export const TRAINING_SESSIONS_KEY = "training_sessions";
const ENDPOINT = "/api/training/sessions";
const LOCK_NAME = "mc-training-sessions";

export type TrainingConflict = { op: TrainingOp; code: string };
type Entry = {
  id: string;
  /** Set until the server has the session. */
  start: TrainingStart | null;
  base: TrainingSession | null;
  queue: TrainingOp[];
  conflicts: TrainingConflict[];
  /** Why the start itself does not go through (`active_session`: another one is live). */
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

/**
 * Reads the account's live session from the server and keeps it here, so this device can resume a
 * session another one started. Null when there is none. A session this device believed live, with
 * nothing left to send, ended elsewhere and is dropped. Rejects when the server cannot be reached.
 */
export async function openLiveTrainingSession(h: AccountHandle, opts: TrainingClientOptions = {}):
    Promise<{ live: LocalTrainingSession | null; recent: TrainingSummary[] }> {
  const { active, recent } = await call<{ active: TrainingSession | null; recent: TrainingSummary[] }>(
    h, ENDPOINT, undefined, opts);
  return changeEntries<{ live: LocalTrainingSession | null; recent: TrainingSummary[] }>(h, (entries) => {
    const kept = entries.filter((e) => e.id === active?.id || e.queue.length > 0 || e.conflicts.length > 0
      || e.base === null || !isLive(e.base));
    if (active === null) return { entries: kept, result: { live: null, recent } };
    const known = kept.find((e) => e.id === active.id)
      ?? emptyEntry(active.id, null);
    const entry = rebased(known, active);
    return { entries: [...kept.filter((e) => e !== known), entry],
      result: { live: viewOf(entry, clock(opts)), recent } };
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
  });
}

/** A refusal the server will repeat for ever. Anything else (no signal, 401, 429, 5xx) is retried. */
function isFinal(e: unknown): e is HttpStatusError {
  return e instanceof HttpStatusError && e.code !== null && [404, 409, 422].includes(e.status);
}

/** Later edits of the same thing were made on top of the refused one, so they are refused with it. */
function dependsOn(op: TrainingOp, refused: TrainingOp): boolean {
  if ("setId" in refused) return "setId" in op && op.setId === refused.setId;
  return refused.type === "details" && op.type === "details";
}

/** Sends one entry until it has nothing left, or the server cannot be reached. */
async function sendEntry(h: AccountHandle, id: string, opts: TrainingClientOptions): Promise<void> {
  for (;;) {
    const entry = (await withLock(() => readEntries(h))).find((e) => e.id === id);
    if (!entry || (entry.start === null && !entry.refresh && entry.queue.length === 0)) return;
    if (entry.start === null && entry.refresh) {
      const { session } = await call<{ session: TrainingSession }>(h, `${ENDPOINT}/${id}`, undefined, opts);
      await changeEntry(h, id, (e) => rebased(e, session));
      continue;
    }
    const ops = entry.queue.slice(0, MAX_OPS_PER_REQUEST);
    try {
      const { session, applied } = entry.start !== null
        ? await call<{ session: TrainingSession; applied: number }>(h, ENDPOINT, { start: entry.start, ops }, opts)
        : await call<{ session: TrainingSession; applied: number }>(h, `${ENDPOINT}/${id}/ops`, { ops }, opts);
      if (entry.start === null && applied === 0) throw new Error("the server took nothing and gave no reason");
      const taken = new Set(ops.slice(0, applied).map((o) => o.opId));
      await changeEntry(h, id, (e) => ({ ...rebased(e, session), queue: e.queue.filter((o) => !taken.has(o.opId)) }));
    } catch (e) {
      if (!isFinal(e)) throw e;
      const code = e.code as string;
      if (entry.start !== null) return changeEntry(h, id, (now) => ({ ...now, blocked: code }));
      await changeEntry(h, id, (now) => {
        const lost = now.queue.filter((o) => o.opId === ops[0].opId || dependsOn(o, ops[0]));
        return { ...now, refresh: true, queue: now.queue.filter((o) => !lost.includes(o)),
          conflicts: [...now.conflicts, ...lost.map((op) => ({ op, code }))] };
      });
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
