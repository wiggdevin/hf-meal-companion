/** Durable per-account log-commit records in IDB `meta`, serialized across tabs and local calls. */
import { AccountChanged, type AccountHandle } from "@/lib/device/account";
import type { LogCommitRequest } from "@/lib/log/contract";
import type { LoggedFood } from "@/lib/types";
import { readSpare, SPARE_DELETES, writeSpare } from "@/lib/log/spare-marks";
import { underBoundedLock } from "@/lib/log/web-lock";
import { getMeta, putMeta } from "@/lib/sync/idb";
import { BACKOFF_MS, FREE_ATTEMPTS, MAX_ATTEMPTS, MAX_UNCONFIRMED, type PendingLogEntry, type PendingState } from "@/lib/log/pending-types";

export const [LOG_QUEUED_EVENT, PENDING_LOG_KEY] = ["meal-companion:log-queued", "pending_log_entries"] as const;
export { BACKOFF_MS, FREE_ATTEMPTS, MAX_ATTEMPTS, MAX_UNCONFIRMED, type PendingLogEntry, type PendingState };

export const announceLog = () => { if (typeof window !== "undefined") window.dispatchEvent(new Event(LOG_QUEUED_EVENT)); };

const spareDeletes = (h: AccountHandle) => readSpare<PendingLogEntry>(h, SPARE_DELETES);
export async function readPendingOrNull(h: AccountHandle): Promise<PendingLogEntry[] | null> {
  try {
    const s = await getMeta(h, PENDING_LOG_KEY), list = Array.isArray(s) ? (s as PendingLogEntry[]) : [], deletes = spareDeletes(h);
    return [...list.filter((r) => !(r.entryId in deletes)), ...Object.values(deletes)];
  } catch (e) { if (e instanceof AccountChanged) throw e; return null; }
}
export const readPending = async (h: AccountHandle) => (await readPendingOrNull(h)) ?? Object.values(spareDeletes(h));

async function writePending(h: AccountHandle, list: PendingLogEntry[]): Promise<boolean> {
  try { await putMeta(h, PENDING_LOG_KEY, list); }
  catch (e) {
    if (e instanceof AccountChanged) throw e;
    console.warn("Could not record which entries are still settling.");
    // A delete that is forgotten brings the meal back, so it is kept where there is room, until this list can be written again.
    writeSpare(h, SPARE_DELETES, Object.fromEntries(list.filter((r) => r.state === "deleted").map((r) => [r.entryId, r])));
    return false;
  }
  writeSpare(h, SPARE_DELETES, {});
  return true;
}

let chain: Promise<unknown> = Promise.resolve();
export const serialize = <T>(work: () => Promise<T>): Promise<T> =>
  underBoundedLock("mc-pending-records", () => { const next = chain.catch(() => {}).then(work); chain = next.catch(() => {}); return next; });

function bounded(list: PendingLogEntry[]): PendingLogEntry[] {
  const withReq = list.filter((r) => r.request !== undefined);
  if (withReq.length <= MAX_UNCONFIRMED) return list;
  const oldest = [...withReq].sort((a, b) => Date.parse(a.markedAt) - Date.parse(b.markedAt)).slice(0, withReq.length - MAX_UNCONFIRMED);
  console.warn(`Dropped ${oldest.length} unsaved log request(s) this phone could not settle.`);
  const drop = new Set(oldest.map((r) => r.entryId));
  return list.map((r) => (drop.has(r.entryId) ? { ...r, request: undefined, card: undefined, state: r.confirmed ? r.state : ("stale" as const) } : r));
}

async function mutate(h: AccountHandle, change: (list: PendingLogEntry[]) => PendingLogEntry[], quiet = false): Promise<boolean> {
  const wrote = await serialize(async () => writePending(h, bounded(change(await readPending(h)))));
  if (!quiet) announceLog();
  return wrote;
}

const upsert = (h: AccountHandle, entryId: string, build: (held: PendingLogEntry | undefined) => PendingLogEntry | null) =>
  mutate(h, (list) => {
    const held = list.find((r) => r.entryId === entryId);
    const next = build(held);
    return next ? [...list.filter((r) => r.entryId !== entryId), next] : list;
  }).then(() => undefined);

export const markInFlight = (h: AccountHandle, entryId: string, userId: string | null, about: { request?: LogCommitRequest; baseRev?: number; automatic?: boolean; card?: LoggedFood } = {}) =>
  upsert(h, entryId, (held) => {
    if (about.automatic && held?.state === "deleted") return null;
    const localDate = about.request?.local_date ?? held?.localDate;
    return {
      entryId, userId: userId ?? held?.userId ?? null, state: "in_flight",
      confirmed: held?.confirmed ?? false, baseRev: about.baseRev ?? held?.baseRev ?? 0,
      ...(held?.confirmed ? {} : { request: about.request ?? held?.request, card: about.card ?? held?.card }),
      ...(localDate === undefined ? {} : { localDate }), ...(held?.durable === true ? {} : { durable: false }),
      ...(!about.automatic && held?.state === "stale" ? { attempts: 0, nextAttemptAt: 0 } : { attempts: held?.attempts ?? 0, nextAttemptAt: held?.nextAttemptAt ?? 0 }),
      markedAt: new Date().toISOString(),
    };
  });

export const markNeedsReconcile = (h: AccountHandle, entryId: string, userId: string | null) =>
  upsert(h, entryId, (held) => held?.state === "deleted" ? null : {
    entryId, userId: held?.userId ?? userId, state: "needs_reconcile",
    confirmed: held?.confirmed ?? false, baseRev: held?.baseRev ?? 0,
    ...(held?.durable === false ? { durable: false } : {}),
    ...(held?.confirmed ? {} : { request: held?.request, card: held?.card }),
    ...(held?.localDate ? { localDate: held.localDate } : {}),
    attempts: held?.attempts ?? 0, nextAttemptAt: held?.nextAttemptAt ?? 0, markedAt: held?.markedAt ?? new Date().toISOString(),
  });

export const markDeleted = (h: AccountHandle, entryId: string, about: { userId?: string | null; confirmed?: boolean; expectRev?: number } = {}) =>
  upsert(h, entryId, (held) => ({
    entryId, userId: held?.userId ?? about.userId ?? null, state: "deleted",
    confirmed: held?.confirmed ?? about.confirmed ?? false, baseRev: held?.baseRev ?? 0,
    ...(held?.durable === false ? { durable: false } : {}), ...(held?.localDate ? { localDate: held.localDate } : {}),
    ...(about.expectRev !== undefined ? { expectRev: about.expectRev } : {}),
    attempts: held?.attempts ?? 0, nextAttemptAt: 0, markedAt: held?.state === "deleted" ? held.markedAt : new Date().toISOString(),
  }));

export const confirmEntry = (h: AccountHandle, entryId: string) =>
  mutate(h, (list) => list.map((r) => (r.entryId === entryId ? { ...r, confirmed: true, request: undefined, card: undefined } : r))).then(() => undefined);
export const markCapped = (h: AccountHandle, entryId: string) =>
  mutate(h, (list) => list.map((r) => (r.entryId === entryId ? { ...r, state: "stale" } : r))).then(() => undefined);
export const clearPending = (h: AccountHandle, entryId: string) =>
  mutate(h, (list) => list.filter((r) => r.entryId !== entryId)).then(() => undefined);

export async function markDurable(h: AccountHandle, entryId: string, durable: boolean): Promise<void> {
  const write = () => mutate(h, (list) => list.map((r) => (r.entryId === entryId ? { ...r, durable } : r)), true);
  if (!(await write())) await write();
}

export const recordFor = async (h: AccountHandle, entryId: string) => (await readPending(h)).find((r) => r.entryId === entryId);
export const isDeleted = async (h: AccountHandle, entryId: string) => (await recordFor(h, entryId))?.state === "deleted";
export const deletedFor = async (h: AccountHandle, userId: string) => (await readPending(h)).filter((r) => r.state === "deleted" && r.attempts < MAX_ATTEMPTS && (r.userId === userId || r.userId === null));
export const baseRevOf = async (h: AccountHandle, entryId: string) => (await recordFor(h, entryId))?.baseRev ?? 0;
export const isInFlight = async (h: AccountHandle, entryId: string) => (await recordFor(h, entryId))?.state === "in_flight";
export const unsavedRequest = async (h: AccountHandle, entryId: string) => { const held = await recordFor(h, entryId); return held?.confirmed === false ? held.request ?? null : null; };

export async function retireExactDelete(h: AccountHandle, entryId: string, expectRev?: number): Promise<boolean> {
  let retired = false;
  await mutate(h, (list) => list.filter((r) => {
    const mine = r.entryId === entryId && r.state === "deleted" && r.expectRev !== undefined && (expectRev === undefined || r.expectRev === expectRev);
    if (mine) retired = true;
    return !mine;
  }));
  return retired;
}

export async function retirePending(h: AccountHandle, entryId: string): Promise<{ deleted: boolean }> {
  let deleted = false;
  await mutate(h, (list) => list.filter((r) => (r.entryId !== entryId ? true : (deleted = r.state === "deleted"))));
  return { deleted };
}

export async function countAttempt(h: AccountHandle, entryId: string, now: number = Date.now()): Promise<boolean> {
  let capped = false;
  await mutate(h, (list) => list.map((r) => {
    if (r.entryId !== entryId) return r;
    const attempts = r.attempts + 1;
    capped = attempts >= MAX_ATTEMPTS;
    if (capped) { console.warn("Gave up reading a logged entry back; it stays marked as not settled."); return r.state === "deleted" ? { ...r, attempts } : { ...r, attempts, state: "stale" as const }; }
    return { ...r, attempts, nextAttemptAt: now + (attempts > FREE_ATTEMPTS ? BACKOFF_MS * 2 ** (attempts - FREE_ATTEMPTS - 1) : 0) };
  }));
  return capped;
}

/** "Sync now": what waits for its next try is due, and what gave up with something still to send gets new tries. */
export const releasePending = (h: AccountHandle) => mutate(h, (list) => list.map((r) => r.state === "stale" && r.request === undefined ? r
  : { ...r, state: r.state === "stale" ? "needs_reconcile" : r.state, attempts: 0, nextAttemptAt: 0 }), true);

export async function claimForUser(h: AccountHandle, userId: string): Promise<PendingLogEntry[]> {
  const list = await readPending(h);
  const mine = list.filter((r) => r.userId === userId || r.userId === null);
  if (mine.length !== list.length) { console.warn("Dropped log entries left pending by another account on this device."); await mutate(h, (cur) => cur.filter((r) => r.userId === userId || r.userId === null)); }
  return mine.filter((r) => r.state === "needs_reconcile");
}

export async function readyNow(h: AccountHandle, entryId: string, userId: string, now: number = Date.now()): Promise<boolean> {
  const held = await recordFor(h, entryId);
  return !!held && held.state !== "stale" && held.state !== "in_flight" && (held.userId === userId || held.userId === null) && held.nextAttemptAt <= now;
}
