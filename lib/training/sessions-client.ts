// Local-first client for training sessions: stores every start/op under one locked meta key, drains post-sync.
import { accountFetch, accountJson, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import { changeEntries, changeEntry, emptyEntry, MALFORMED, readEntries, withLock, withoutRefused, type Entry,
  type TrainingConflict } from "@/lib/training/local-entries";
import { MAX_OPS_PER_REQUEST, MAX_REQUEST_BYTES, trainingOpSchema, trainingStartSchema, type TrainingOp, type TrainingSession,
  type TrainingStart, type TrainingSummary } from "@/lib/training/schema";
import { applyOp, applyOps, startSession } from "@/lib/training/session";
import { REFUSED_FOR_GOOD, TrainingRefused } from "@/lib/training/shared";
import { deviceTagForTab, recordTabActivity } from "@/lib/training/tab-lock";

export { TRAINING_SESSIONS_KEY, type TrainingConflict } from "@/lib/training/local-entries";
export { TrainingRefused };
export { landedWorkout } from "@/lib/training/session"; // Today reads both from one chunk.

const ENDPOINT = "/api/training/sessions", MISSING = "session_not_found";
const TERMINAL: readonly string[] = REFUSED_FOR_GOOD;
export type LocalTrainingSession = {
  session: TrainingSession; sync: "synced" | "pending" | "conflict"; conflicts: TrainingConflict[];
  blocked: string | null; recorded: TrainingSession; // includes TERMINAL-refused ops so the user can inspect before dismissal
  landed: boolean; // The account has it as finished, so it has its workout too, or the person removed that one in Body.
};
type Without<T, K extends string> = T extends unknown ? Omit<T, K> : never;
export type TrainingOpInput = Without<TrainingOp, "opId" | "at">;
export type TimedOpInput = TrainingOpInput & { at?: string };
export type TrainingClientOptions = { fetchImpl?: typeof fetch; now?: () => Date; tabId?: string };
export type LiveTraining = { live: LocalTrainingSession | null; unreadable: string | null; recent: TrainingSummary[] };
const clock = (opts: TrainingClientOptions) => opts.now?.() ?? new Date();
const isLive = (s: TrainingSession) => s.status === "active" || s.status === "paused";
const isOver = (e: Entry) => [...TERMINAL, MALFORMED].includes(e.blocked ?? "");
const settled = (e: Entry) => e.start === null && e.base !== null && !isLive(e.base) && e.queue.length === 0 && e.conflicts.length === 0;
/** Finished lifts that stay on the phone when the next session starts: the next lift is compared with them. */
const KEPT_LIFTS = 5;
const keptLifts = (entries: Entry[]) => entries.filter((e) => settled(e) && e.blocked === null && e.base?.kind === "lift" && e.base.status === "finished")
  .sort((a, b) => Date.parse(b.base!.startedAt) - Date.parse(a.base!.startedAt)).slice(0, KEPT_LIFTS);
/** A finished session that was corrected on another device: the account's list holds a later revision of it. */
const correctedElsewhere = (e: Entry, r: TrainingSummary | undefined) => settled(e) && e.base !== null && (r?.rev ?? 0) > e.base.rev;
const replay = (s: TrainingSession, ops: TrainingOp[], now: Date) => ops.reduce((on, op) => applyOp(on, op, now).session ?? on, s);
const sessionOf = (e: Entry, now: Date) => replay(e.base ?? startSession(e.start as TrainingStart, now), e.queue, now);
const recordedOf = (e: Entry, session: TrainingSession, now: Date) =>
  TERMINAL.includes(e.blocked ?? "")
    ? replay(session, e.conflicts.flatMap(({ op, code }) => (code === e.blocked ? trainingOpSchema.safeParse(op).data ?? [] : [])), now)
    : session;
const rebased = (e: Entry, session: TrainingSession): Entry => ({
  ...e, start: null, blocked: null, refresh: false,
  base: e.base !== null && e.base.rev > session.rev ? e.base : session,
});
const viewOf = (e: Entry, now: Date): LocalTrainingSession => {
  const sync = e.conflicts.length > 0 || e.blocked !== null ? "conflict" : e.start !== null || e.queue.length > 0 ? "pending" : "synced";
  const session = sessionOf(e, now);
  return { session, sync, conflicts: e.conflicts, blocked: e.blocked, recorded: recordedOf(e, session, now), landed: e.base?.status === "finished" };
};
export async function localTrainingSessions(h: AccountHandle, opts: TrainingClientOptions = {}): Promise<LocalTrainingSession[]> {
  const entries = await withLock(() => readEntries(h), { userId: h.userId, tabId: opts.tabId, mode: "read" });
  return entries.map((e) => viewOf(e, clock(opts)));
}
function withOps(entry: Entry, build: (session: TrainingSession) => TimedOpInput[], now: Date, tabId?: string): Entry {
  const session = sessionOf(entry, now), device = deviceTagForTab(tabId);
  const ops = build(session).map((input) => trainingOpSchema.parse({ at: now.toISOString(), device, ...input, opId: crypto.randomUUID() }));
  const { rejection } = applyOps(session, ops, now);
  if (rejection) throw new TrainingRefused(rejection.code, rejection.message);
  return { ...entry, queue: [...entry.queue, ...ops] };
}
export async function startTrainingSession(
  h: AccountHandle, input: Omit<TrainingStart, "id" | "startedAt"> & { startedAt?: string },
  opts: TrainingClientOptions = {}, build: (session: TrainingSession) => TimedOpInput[] = () => [],
): Promise<LocalTrainingSession> {
  const now = clock(opts), start = trainingStartSchema.parse({ startedAt: now.toISOString(), ...input, id: crypto.randomUUID() });
  const local = await changeEntries(h, (entries) => {
    if (entries.some((e) => isLive(sessionOf(e, now)))) throw new TrainingRefused("active_session", "Another session is in progress.");
    const entry = withOps(emptyEntry(start.id, start), build, now, opts.tabId);
    const kept = keptLifts(entries);
    return { entries: [...entries.filter((e) => !settled(e) || kept.includes(e)), entry], result: viewOf(entry, now) };
  }, opts.tabId);
  recordTabActivity({ userId: h.userId, sessionId: start.id, action: isLive(local.session) ? "start" : "end", tabId: opts.tabId });
  return local;
}
export async function recordTrainingOps(
  h: AccountHandle, sessionId: string, build: (session: TrainingSession) => TimedOpInput[], opts: TrainingClientOptions = {},
): Promise<LocalTrainingSession> {
  let ended = false;
  const local = await changeEntries(h, (entries) => {
    const now = clock(opts), entry = entries.find((e) => e.id === sessionId);
    if (!entry) throw new TrainingRefused("not_found", "This session is not on this device.");
    const wasLive = isLive(sessionOf(entry, now)), next = withOps(entry, build, now, opts.tabId), view = viewOf(next, now);
    ended = wasLive && !isLive(view.session);
    return { entries: entries.map((e) => (e === entry ? next : e)), result: view };
  }, opts.tabId);
  recordTabActivity({ userId: h.userId, sessionId, action: ended ? "end" : "write", tabId: opts.tabId });
  return local;
}
export const recordTrainingOp = (h: AccountHandle, sessionId: string, input: TimedOpInput, opts: TrainingClientOptions = {}) =>
  recordTrainingOps(h, sessionId, () => [{ at: clock(opts).toISOString(), ...input }], opts);
export const dismissTrainingConflict = (h: AccountHandle, sessionId: string, opId: string, opts: TrainingClientOptions = {}) =>
  changeEntry(h, sessionId, (e) => ({ ...e, conflicts: e.conflicts.filter((c) => c.op.opId !== opId) }), opts.tabId);
const withoutDistance = (obj: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(obj).filter(([k, v]) => k !== "distanceM" && v !== undefined));
/** Clears only `distanceM` from a conflicted `details`/`finish` op so other refused fields stay visible. */
export const resolveTrainingDistanceConflict = (h: AccountHandle, sessionId: string, opId: string, opts: TrainingClientOptions = {}) =>
  changeEntry(h, sessionId, (e) => ({
    ...e,
    conflicts: e.conflicts.flatMap((c): TrainingConflict[] => {
      if (c.op.opId !== opId) return [c];
      if (c.op.type === "details") {
        const rest = withoutDistance(c.op.patch);
        return Object.keys(rest).length === 0 ? [] : [{ ...c, op: { ...c.op, patch: rest as typeof c.op.patch } }];
      }
      if (c.op.type === "finish" && c.op.details !== undefined) {
        const rest = withoutDistance(c.op.details);
        return Object.keys(rest).length === 0 ? [] : [{ ...c, op: { ...c.op, details: rest as typeof c.op.details } }];
      }
      return [];
    }),
  }), opts.tabId);
export const dismissTrainingSession = (h: AccountHandle, sessionId: string, opts: TrainingClientOptions = {}) =>
  changeEntries(h, (entries) => {
    if (entries.some((e) => e.id === sessionId && !isOver(e))) {
      throw new TrainingRefused("not_dismissible", "This session can still be changed. Finish or discard it.");
    }
    return { entries: entries.filter((e) => e.id !== sessionId), result: undefined };
  }, opts.tabId);

class NotDone extends Error {
  constructor(readonly status: number, readonly code: string | null) { super(`request failed with ${status} (${code})`); }
}
const isFinal = (e: unknown): e is NotDone => e instanceof NotDone && e.code !== null && [404, 409, 422].includes(e.status);

async function call<T>(h: AccountHandle, url: string, body: unknown, opts: TrainingClientOptions): Promise<T> {
  const init: RequestInit = body === undefined
    ? { cache: "no-store" }
    : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
  const res = await accountFetch(h, url, init, { budget: "commit", fetchImpl: opts.fetchImpl });
  if (res.ok) return accountJson<T>(h, res);
  const answer = await accountJson<{ error?: unknown } | null>(h, res).catch((e) => { rethrowAccountChanged(e); return null; });
  throw new NotDone(res.status, typeof answer?.error === "string" ? answer.error : null);
}

/** The finished sessions the account knows of, the newest first. Only reads: what this phone holds stays as it is. */
export const recentTrainingSessions = async (h: AccountHandle, opts: TrainingClientOptions = {}): Promise<TrainingSummary[]> =>
  (await call<{ recent: TrainingSummary[] }>(h, ENDPOINT, undefined, opts)).recent;
export async function openLiveTrainingSession(h: AccountHandle, opts: TrainingClientOptions = {}): Promise<LiveTraining> {
  const beforeEntries = await withLock(() => readEntries(h), { userId: h.userId, tabId: opts.tabId, mode: "read" });
  const asked = new Map(beforeEntries.map((e) => [e.id, JSON.stringify(e)]));
  const { active, unreadable, recent } = await call<{ active: TrainingSession | null; unreadable: string | null; recent: TrainingSummary[] }>(h, ENDPOINT, undefined, opts);
  if (active === null && beforeEntries.length === 0) return { live: null, unreadable, recent };
  // Fetch conflicted live entries with empty queues so remote finish/discard still transitions them out of live.
  const staleCopies = beforeEntries.filter(
    (e) => (e.base !== null && isLive(e.base) && e.id !== active?.id && e.id !== unreadable && e.queue.length === 0 && e.conflicts.length > 0)
      || correctedElsewhere(e, recent.find((r) => r.id === e.id)),
  );
  const resolved = new Map<string, { session: TrainingSession } | { blocked: string }>();
  for (const stale of staleCopies) {
    try {
      resolved.set(stale.id, { session: (await call<{ session: TrainingSession }>(h, `${ENDPOINT}/${stale.id}`, undefined, opts)).session });
    } catch (e) {
      rethrowAccountChanged(e);
      if (!settled(stale) && isFinal(e) && TERMINAL.includes(e.code as string)) resolved.set(stale.id, { blocked: e.code as string });
    }
  }
  return changeEntries<LiveTraining>(h, (entries) => {
    const kept = entries
      .filter((e) => e.id === active?.id || e.id === unreadable || e.queue.length > 0 || e.conflicts.length > 0 || e.base === null || !isLive(e.base) || asked.get(e.id) !== JSON.stringify(e))
      .map((e) => {
        if (e.id === unreadable && !isOver(e)) return { ...e, blocked: "unreadable" };
        const update = asked.get(e.id) === JSON.stringify(e) ? resolved.get(e.id) : undefined;
        return !update ? e : "session" in update ? rebased(e, update.session) : { ...e, blocked: update.blocked, refresh: false };
      });
    if (active === null) return { entries: kept, result: { live: null, unreadable, recent } };
    const known = kept.find((e) => e.id === active.id) ?? emptyEntry(active.id, null);
    const entry = rebased(known, active);
    return { entries: [...kept.filter((e) => e !== known), entry], result: { live: viewOf(entry, clock(opts)), unreadable, recent } };
  }, opts.tabId);
}

export async function discardUnreadableSession(h: AccountHandle, sessionId: string, opts: TrainingClientOptions = {}): Promise<void> {
  const op = trainingOpSchema.parse({ opId: crypto.randomUUID(), at: clock(opts).toISOString(), type: "discard" });
  await call(h, `${ENDPOINT}/${sessionId}/ops`, { ops: [op] }, opts);
  await changeEntries(h, (entries) => ({ entries: entries.filter((e) => e.id !== sessionId), result: undefined }), opts.tabId).catch((e) => {
    rethrowAccountChanged(e);
    throw new TrainingRefused("not_cleared", "Discarded in the account, and still on this device.");
  });
}

export async function openTrainingSession(h: AccountHandle, sessionId: string, opts: TrainingClientOptions = {}): Promise<LocalTrainingSession> {
  const { session } = await call<{ session: TrainingSession }>(h, `${ENDPOINT}/${sessionId}`, undefined, opts);
  return changeEntries(h, (entries) => {
    const known = entries.find((e) => e.id === sessionId) ?? emptyEntry(sessionId, null);
    const entry = rebased(known, session);
    return { entries: [...entries.filter((e) => e !== known), entry], result: viewOf(entry, clock(opts)) };
  }, opts.tabId);
}

const bytesOf = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;
function nextBatch(entry: Entry): TrainingOp[] {
  let size = bytesOf(entry.start === null ? { ops: [] } : { start: entry.start, ops: [] });
  const over = entry.queue.findIndex((op, i) => { size += bytesOf(op) + 1; return i > 0 && (i >= MAX_OPS_PER_REQUEST || size > MAX_REQUEST_BYTES); });
  return over === -1 ? entry.queue : entry.queue.slice(0, over);
}

function leftOut(session: TrainingSession, taken: TrainingOp[]): TrainingConflict[] {
  const refused = new Map(session.history.map((h) => [h.op.opId, h.refused]));
  return taken.flatMap((op) => { const code = refused.get(op.opId); return code ? [{ op, code }] : []; });
}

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
      await changeEntry(h, id, (e) => ({
        ...rebased(e, session),
        queue: e.queue.filter((o) => !taken.has(o.opId)),
        conflicts: [...e.conflicts, ...leftOut(session, e.queue.filter((o) => taken.has(o.opId)))],
      }), opts.tabId);
    } catch (e) {
      if (!isFinal(e)) throw e;
      const code = e.code as string;
      if (code === MISSING && entry.start !== null) throw e;
      if (TERMINAL.includes(code) && (entry.start !== null || code !== "workout_taken")) {
        return changeEntry(h, id, (now) => ({ ...now, blocked: code, refresh: false, queue: [], conflicts: [...now.conflicts, ...now.queue.map((op) => ({ op, code }))] }), opts.tabId);
      }
      if (entry.start !== null || code === "unreadable") {
        const open = (now: Entry) => (entry.start !== null ? now.start !== null : entry.refresh ? now.refresh : now.queue.some((op) => op.opId === ops[0].opId));
        return changeEntry(h, id, (now) => (open(now) ? { ...now, blocked: code, refresh: false } : now), opts.tabId);
      }
      if (entry.refresh) throw e;
      await changeEntry(h, id, (now) => withoutRefused(now, ops[0], code), opts.tabId);
    }
  }
}

const inFlight = new Map<string, Promise<void>>();
export function drainTrainingSessions(h: AccountHandle, opts: TrainingClientOptions = {}): Promise<void> {
  const run = (inFlight.get(h.userId) ?? Promise.resolve()).catch(() => undefined).then(async () => {
    for (const e of await withLock(() => readEntries(h), { userId: h.userId, tabId: opts.tabId, mode: "read" })) {
      if (settled(e) && !e.refresh) continue; // Nothing to send, and each look reads every stored session again.
      try { await sendEntry(h, e.id, opts); } catch (error) { rethrowAccountChanged(error); }
    }
  });
  inFlight.set(h.userId, run);
  return run.finally(() => { if (inFlight.get(h.userId) === run) inFlight.delete(h.userId); });
}
