/**
 * Where the phone keeps its training sessions (JADOS 05a): one key in the account's `meta` store, read
 * and written under one lock. What is stored was written by some version of this app, not always by this
 * one, so every entry is checked as it is read (`readEntries`). Who sends it: lib/training/sessions-client.ts.
 */
import { z } from "zod";
import type { AccountHandle } from "@/lib/device/account";
import { getMeta, putMeta } from "@/lib/sync/idb";
import {
  trainingOpSchema, trainingSessionSchema, trainingStartSchema, type TrainingOp, type TrainingStart,
} from "@/lib/training/schema";
import { startSession } from "@/lib/training/session";
import { withCrossTabLock } from "@/lib/training/tab-lock";

/** The `meta` key the local sessions live under. */
export const TRAINING_SESSIONS_KEY = "training_sessions";
const LOCK_NAME = "mc-training-sessions";
/** An entry this version cannot read: its `session` is an empty stand-in, the rest is in `conflicts`. */
export const MALFORMED = "malformed";

/** Something stored that this version cannot read, kept as it was until the person dismisses it. */
export type UnreadableOp = { type: "unreadable"; opId: string; stored: unknown };
export type TrainingConflict = { op: TrainingOp | UnreadableOp; code: string };

const entrySchema = z.object({
  id: z.uuid(),
  /** Set until the server has the session. */
  start: trainingStartSchema.nullable(),
  base: trainingSessionSchema.nullable(),
  queue: z.array(trainingOpSchema),
  /** Only shown and dismissed, never sent again, so any operation with an id will do. */
  conflicts: z.array(z.object({ code: z.string(), op: z.looseObject({ type: z.string(), opId: z.string() }) })),
  /**
   * Why nothing of this session goes through: `active_session` (its start waits for another live one)
   * or `unreadable` (the server cannot read its copy; a discard still works). These clear by themselves.
   * The others do not (`TERMINAL` in sessions-client.ts, and `malformed`): what was queued is in
   * `conflicts`; offer `dismissTrainingSession`.
   */
  blocked: z.string().nullable(),
  /** The server refused something, so `base` must be read again before the next send. */
  refresh: z.boolean(),
}).refine((e) => e.start !== null || e.base !== null, "neither a start nor a server copy");
export type Entry = Omit<z.infer<typeof entrySchema>, "conflicts"> & { conflicts: TrainingConflict[] };

export function emptyEntry(id: string, start: TrainingStart | null): Entry {
  return { id, start, base: null, queue: [], conflicts: [], blocked: null, refresh: false };
}

/** One read-modify-write at a time per account across tabs (Web Locks, with localStorage/BroadcastChannel fallback). */
export function withLock<T>(
  work: () => Promise<T>,
  opts: { userId?: string; tabId?: string; mode?: "read" | "write" } = {},
): Promise<T> {
  const lockName = opts.userId ? `${LOCK_NAME}:${opts.userId}` : LOCK_NAME;
  return withCrossTabLock(lockName, work, { ...(opts.tabId ? { tabId: opts.tabId } : {}), mode: opts.mode ?? "write" });
}

const carriesDetails = (op: TrainingOp) => op.type === "details" || (op.type === "finish" && op.details !== undefined);

/**
 * The entry without an operation that will never go through. Later edits of the same thing were made on
 * top of it and go with it: the `baseRev` they name counts a change that never happened, and could match
 * one of another device. A later finish still ends the session, without the details it carried.
 */
function without(e: Entry, refused: TrainingOp, code: string): Entry {
  const lost = e.queue.filter((op) => op.opId === refused.opId || ("setId" in refused
    ? "setId" in op && op.setId === refused.setId : carriesDetails(refused) && carriesDetails(op)));
  const queue = e.queue.flatMap((op): TrainingOp[] => (!lost.includes(op) ? [op]
    : op.type === "finish" && op.opId !== refused.opId ? [{ ...op, details: undefined, baseRev: undefined }] : []));
  return { ...e, refresh: true, queue, conflicts: [...e.conflicts, ...lost.map((op) => ({ op, code }))] };
}

/** A refusal that comes late, for an operation another tab has dealt with, takes nothing with it. */
export function withoutRefused(e: Entry, refused: TrainingOp, code: string): Entry {
  return e.queue.some((op) => op.opId === refused.opId) ? without(e, refused, code) : e;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const unreadable = (stored: unknown, code: string): TrainingConflict => ({ code, op: { type: "unreadable", stored,
  opId: isRecord(stored) && typeof stored.opId === "string" ? stored.opId : crypto.randomUUID() } });

/**
 * One stored entry as this version reads it. A queued operation it does not know (`link_import`, which
 * no screen ever sent) becomes a conflict, with the edits of the same thing; the others stay queued.
 * Anything else it cannot read makes the whole entry one conflict (`malformed`), which blocks nothing.
 */
function readEntry(stored: unknown): { entry: Entry; changed: boolean } {
  const whole = entrySchema.safeParse(stored);
  if (whole.success) return { entry: whole.data as Entry, changed: false };
  if (isRecord(stored) && Array.isArray(stored.queue)) {
    const unknown = stored.queue.filter((op) => !trainingOpSchema.safeParse(op).success);
    const rest = entrySchema.safeParse({ ...stored, queue: stored.queue.filter((op) => !unknown.includes(op)) });
    if (rest.success) {
      const known = rest.data as Entry;
      const entry = { ...known, conflicts: [...known.conflicts, ...unknown.map((op) => unreadable(op, "unsupported"))] };
      return { changed: true,
        entry: unknown.filter(isRecord).reduce<Entry>((e, op) => without(e, op as TrainingOp, "unsupported"), entry) };
    }
  }
  const id = z.uuid().safeParse(isRecord(stored) ? stored.id : null).data ?? crypto.randomUUID();
  const standIn = startSession({ id, kind: "lift", origin: "web", tz: "UTC", startedAt: new Date(0).toISOString() }, new Date(0));
  return { changed: true, entry: { ...emptyEntry(id, null), base: { ...standIn, status: "discarded" },
    blocked: MALFORMED, conflicts: [unreadable(stored, MALFORMED)] } };
}

/** Inside the lock only: what could not be read is stored in the form it got, so its ids stay the same. */
export async function readEntries(h: AccountHandle): Promise<Entry[]> {
  const stored = await getMeta(h, TRAINING_SESSIONS_KEY);
  if (!Array.isArray(stored)) return [];
  const read = stored.map(readEntry);
  const entries = read.map((r) => r.entry);
  if (read.some((r) => r.changed)) await putMeta(h, TRAINING_SESSIONS_KEY, entries);
  return entries;
}

/** A failed write rejects: a set the phone could not keep must not look saved. */
export function changeEntries<T>(h: AccountHandle, change: (entries: Entry[]) => { entries: Entry[]; result: T },
  tabId?: string): Promise<T> {
  return withLock(async () => {
    const { entries, result } = change(await readEntries(h));
    await putMeta(h, TRAINING_SESSIONS_KEY, entries);
    return result;
  }, { userId: h.userId, tabId, mode: "write" });
}

export function changeEntry(h: AccountHandle, id: string, change: (e: Entry) => Entry, tabId?: string): Promise<void> {
  return changeEntries(h, (entries) => ({ result: undefined,
    entries: entries.map((e) => (e.id === id ? change(e) : e)) }), tabId);
}
