// Account-scoped meta storage & validation for local training sessions under one cross-tab lock.
import { z } from "zod";
import type { AccountHandle } from "@/lib/device/account";
import { getMeta, putMeta } from "@/lib/sync/idb";
import { trainingOpSchema, trainingSessionSchema, trainingStartSchema, type TrainingOp, type TrainingStart } from "@/lib/training/schema";
import { startSession } from "@/lib/training/session";
import { TRAINING_SESSIONS_KEY } from "@/lib/training/storage-key";
import { withCrossTabLock } from "@/lib/training/tab-lock";

export { TRAINING_SESSIONS_KEY };
export const MALFORMED = "malformed";
const LOCK_NAME = "mc-training-sessions";

type UnreadableOp = { type: "unreadable"; opId: string; stored: unknown };
export type TrainingConflict = { op: TrainingOp | UnreadableOp; code: string };

const entrySchema = z.object({
  id: z.uuid(),
  start: trainingStartSchema.nullable(),
  base: trainingSessionSchema.nullable(),
  queue: z.array(trainingOpSchema),
  conflicts: z.array(z.object({ code: z.string(), op: z.looseObject({ type: z.string(), opId: z.string() }) })),
  blocked: z.string().nullable(),
  refresh: z.boolean(),
}).refine((e) => e.start !== null || e.base !== null, "neither a start nor a server copy");
export type Entry = Omit<z.infer<typeof entrySchema>, "conflicts"> & { conflicts: TrainingConflict[] };

export const emptyEntry = (id: string, start: TrainingStart | null): Entry =>
  ({ id, start, base: null, queue: [], conflicts: [], blocked: null, refresh: false });

export const withLock = <T>(work: () => Promise<T>, opts: { userId?: string; tabId?: string; mode?: "read" | "write" } = {}): Promise<T> =>
  withCrossTabLock(opts.userId ? `${LOCK_NAME}:${opts.userId}` : LOCK_NAME, work, { ...(opts.tabId ? { tabId: opts.tabId } : {}), mode: opts.mode ?? "write" });

const carriesDetails = (op: TrainingOp) => op.type === "details" || (op.type === "finish" && op.details !== undefined);
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const unreadable = (stored: unknown, code: string): TrainingConflict => ({
  code, op: { type: "unreadable", stored, opId: isRecord(stored) && typeof stored.opId === "string" ? stored.opId : crypto.randomUUID() },
});

/** Drops a refused op plus dependent queued ops on the same target; a later `finish` still ends without details. */
function without(e: Entry, refused: TrainingOp, code: string): Entry {
  const lost = e.queue.filter((op) => op.opId === refused.opId || ("setId" in refused ? "setId" in op && op.setId === refused.setId : carriesDetails(refused) && carriesDetails(op)));
  const queue = e.queue.flatMap((op): TrainingOp[] =>
    !lost.includes(op) ? [op] : op.type === "finish" && op.opId !== refused.opId ? [{ ...op, details: undefined, baseRev: undefined }] : []);
  return { ...e, refresh: true, queue, conflicts: [...e.conflicts, ...lost.map((op) => ({ op, code }))] };
}

export const withoutRefused = (e: Entry, refused: TrainingOp, code: string): Entry =>
  e.queue.some((op) => op.opId === refused.opId) ? without(e, refused, code) : e;

function readEntry(stored: unknown): { entry: Entry; changed: boolean } {
  const whole = entrySchema.safeParse(stored);
  if (whole.success) return { entry: whole.data as Entry, changed: false };
  if (isRecord(stored) && Array.isArray(stored.queue)) {
    const unknown = stored.queue.filter((op) => !trainingOpSchema.safeParse(op).success);
    const rest = entrySchema.safeParse({ ...stored, queue: stored.queue.filter((op) => !unknown.includes(op)) });
    if (rest.success) {
      const known = rest.data as Entry;
      const entry = { ...known, conflicts: [...known.conflicts, ...unknown.map((op) => unreadable(op, "unsupported"))] };
      return { changed: true, entry: unknown.filter(isRecord).reduce<Entry>((e, op) => without(e, op as TrainingOp, "unsupported"), entry) };
    }
  }
  const id = z.uuid().safeParse(isRecord(stored) ? stored.id : null).data ?? crypto.randomUUID();
  const standIn = startSession({ id, kind: "lift", origin: "web", tz: "UTC", startedAt: new Date(0).toISOString() }, new Date(0));
  return { changed: true, entry: { ...emptyEntry(id, null), base: { ...standIn, status: "discarded" }, blocked: MALFORMED, conflicts: [unreadable(stored, MALFORMED)] } };
}

export async function readEntries(h: AccountHandle): Promise<Entry[]> {
  const stored = await getMeta(h, TRAINING_SESSIONS_KEY);
  if (!Array.isArray(stored)) return [];
  const read = stored.map(readEntry);
  const entries = read.map((r) => r.entry);
  if (read.some((r) => r.changed)) await putMeta(h, TRAINING_SESSIONS_KEY, entries);
  return entries;
}

export const changeEntries = <T>(h: AccountHandle, change: (entries: Entry[]) => { entries: Entry[]; result: T }, tabId?: string): Promise<T> =>
  withLock(async () => {
    const { entries, result } = change(await readEntries(h));
    await putMeta(h, TRAINING_SESSIONS_KEY, entries);
    return result;
  }, { userId: h.userId, tabId, mode: "write" });

export const changeEntry = (h: AccountHandle, id: string, change: (e: Entry) => Entry, tabId?: string): Promise<void> =>
  changeEntries(h, (entries) => ({ result: undefined, entries: entries.map((e) => (e.id === id ? change(e) : e)) }), tabId);
