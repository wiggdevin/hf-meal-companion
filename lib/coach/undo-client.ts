"use client";

// Client half of server-recorded coach Undo; pairs with app/api/coach/undo and lib/coach/undo-types.ts.
import { accountFetch, accountJson, accountKey, AccountChanged, isCurrent, type AccountHandle } from "@/lib/device/account";
import { assertNoQueuedEdit } from "@/lib/coach/apply-log";
import { projectServerUndo } from "@/lib/coach/undo-projection";
import { inEntryTurn } from "@/lib/log/entry-turn";
import { UNDO_ERRORS, type CoachUndoPage, type CoachUndoView } from "@/lib/coach/undo-types";
import { DEADLINES, DeadlineExceeded } from "@/lib/fetch-with-deadline";

export type { CoachUndoPage, CoachUndoView } from "@/lib/coach/undo-types";
export type CoachUndoFilter = { threadId?: string; messageId?: string; actionId?: string; before?: string };
export type UndoPlan = { via: "server"; record: CoachUndoView; already?: true } | { via: "local" } | { via: "none" }
  /** Another phone made the change, and this is the token that it left. */
  | { via: "token"; token: Record<string, unknown> };
type Opts = { fetchImpl?: typeof fetch };
type Source = { messageId: string; cardIndex: number };
type Pending = { actionId: string; kind: string; token: object; threadId?: string; source?: Source; undone: boolean; maybeStored?: boolean };
type PostOutcome = "stored" | "refused" | "unsent" | "unanswered";
type PerformAnswer = { status: "undone" } | { status: "refused"; code: string; reason: string } | { status: "unknown" };

const PENDING_KEY = "coach-undo:pending", STORED_KEY = "coach-undo:stored", DONE_KEY = "coach-undo:done";
const PENDING_LIMIT = 200, LIST_PAGES_MAX = 60;
export const UNDO_TOTAL_MS = 15_000;
export const UNDO_UNCONFIRMED_REASON = "Undo could not be confirmed. Check the connection and try again.";
export const UNDO_PHONE_ONLY_REASON = "This change can only be undone on the phone that made it.";
export const UNDO_REFUSAL_COPY: Readonly<Record<string, string>> = {
  [UNDO_ERRORS.receiptMismatch]: "That no longer matches what the coach changed, so Undo left it alone.",
  [UNDO_ERRORS.receiptRecord]: "This was recorded by the server. Undo it from the list.",
  [UNDO_ERRORS.receiptInconsistent]: UNDO_PHONE_ONLY_REASON, [UNDO_ERRORS.sourceMismatch]: UNDO_PHONE_ONLY_REASON,
};
const LOCAL_OK = new Set<string>([UNDO_ERRORS.notSynced, UNDO_ERRORS.localOnly, UNDO_ERRORS.notFound, UNDO_ERRORS.expired]);
const recording = new Map<string, Promise<void>>();
const keyOf = (h: AccountHandle, id: string) => `${h.userId}:${id}`;
const isOffline = () => typeof navigator !== "undefined" && navigator.onLine === false;
export const resetUndoRecords = (): void => { recording.clear(); };

function withTimeout<T>(ms: number, onTimeout: () => Error, work: () => Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const over = new Promise<never>((_r, reject) => { timer = setTimeout(() => reject(onTimeout()), ms); });
  const running = work();
  void running.catch(() => undefined);
  return Promise.race([running, over]).finally(() => clearTimeout(timer));
}
const wholeRequest = <T>(work: () => Promise<T>) => withTimeout(DEADLINES.undo, () => new DeadlineExceeded("undo", DEADLINES.undo), work);

function readJson<T>(h: AccountHandle, key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem(accountKey(h, key)) ?? "null") ?? fallback; } catch { return fallback; }
}
function writeJson(h: AccountHandle, key: string, value: unknown): void {
  if (!isCurrent(h)) return;
  try { localStorage.setItem(accountKey(h, key), JSON.stringify(value)); } catch { /* storage unavailable */ }
}
const readPending = (h: AccountHandle): Pending[] => { const v = readJson<unknown>(h, PENDING_KEY, []); return Array.isArray(v) ? v as Pending[] : []; };
const writePending = (h: AccountHandle, entries: Pending[]) => writeJson(h, PENDING_KEY, entries.slice(-PENDING_LIMIT));
const queue = (h: AccountHandle, entry: Pending) => writePending(h, [...readPending(h).filter((i) => i.actionId !== entry.actionId), entry]);
const pendingFor = (h: AccountHandle, id: string) => readPending(h).find((i) => i.actionId === id);

function readMarks(h: AccountHandle, name: string): Record<string, number> {
  const parsed = readJson<unknown>(h, name, {});
  if (Array.isArray(parsed)) return Object.fromEntries(parsed.filter((id): id is string => typeof id === "string").map((id) => [id, Date.now()]));
  return parsed !== null && typeof parsed === "object" ? parsed as Record<string, number> : {};
}
// Never pruned so a long-lived token can never be applied twice.
const addMark = (h: AccountHandle, name: string, id: string) => writeJson(h, name, { ...readMarks(h, name), [id]: Date.now() });
const hasMark = (h: AccountHandle, name: string, id: string) => Object.hasOwn(readMarks(h, name), id);
export const isUndoneHere = (h: AccountHandle, actionId: string): boolean => hasMark(h, DONE_KEY, actionId);
export const noteUndoneHere = (h: AccountHandle, actionId: string): void => addMark(h, DONE_KEY, actionId);

async function postRecord(h: AccountHandle, entry: Pending, opts: Opts): Promise<PostOutcome> {
  if (isOffline()) return "unsent";
  let status: number;
  try {
    status = await wholeRequest(async () => (await accountFetch(h, "/api/coach/undo", {
      method: "POST", cache: "no-store", headers: { "content-type": "application/json" },
      body: JSON.stringify({
        actionId: entry.actionId, kind: entry.kind, token: entry.token,
        ...(entry.threadId ? { threadId: entry.threadId } : {}), ...(entry.source ? { source: entry.source } : {}),
        ...(entry.undone ? { undone: true } : {}),
      }),
    }, { fetchImpl: opts.fetchImpl, budget: "undo" })).status);
  } catch (error) { if (error instanceof AccountChanged) throw error; return "unanswered"; }
  if (status >= 200 && status < 300) { addMark(h, STORED_KEY, entry.actionId); return "stored"; }
  return status === 429 || status === 401 ? "unsent" : status >= 500 ? "unanswered" : "refused";
}

function requeue(h: AccountHandle, entry: Pending, outcome: PostOutcome): void {
  const maybeStored = entry.maybeStored === true || outcome === "unanswered";
  const current = pendingFor(h, entry.actionId);
  if (current && current.undone !== entry.undone) { if (maybeStored && !current.maybeStored) queue(h, { ...current, maybeStored }); return; }
  queue(h, { ...(current ?? entry), maybeStored });
}
function settlePending(h: AccountHandle, entry: Pending, outcome: PostOutcome): void {
  if (outcome === "unsent" || outcome === "unanswered") { if (outcome === "unanswered" && !entry.maybeStored) requeue(h, entry, outcome); return; }
  writePending(h, readPending(h).filter((i) => !(i.actionId === entry.actionId && i.undone === entry.undone)));
}
async function flushOne(h: AccountHandle, actionId: string, opts: Opts): Promise<void> {
  const entry = pendingFor(h, actionId);
  if (entry) settlePending(h, entry, await postRecord(h, entry, opts));
}
let flushing: Promise<void> = Promise.resolve();
export function flushPendingUndos(h: AccountHandle, opts: Opts = {}): Promise<void> {
  const run = flushing.then(async () => { for (const e of readPending(h)) settlePending(h, e, await postRecord(h, e, opts)); });
  flushing = run.catch(() => undefined);
  return run;
}

export function startRecording(
  h: AccountHandle, action: { actionId: string; kind: string }, token: object,
  opts: Opts & { threadId?: string | null; source?: Source } = {},
): Promise<void> {
  const entry: Pending = {
    actionId: action.actionId, kind: action.kind, token, undone: false,
    ...(opts.threadId ? { threadId: opts.threadId } : {}), ...(opts.source ? { source: opts.source } : {}),
  };
  const key = keyOf(h, action.actionId);
  const work = postRecord(h, entry, opts)
    .then((outcome) => { if (outcome === "unsent" || outcome === "unanswered") requeue(h, entry, outcome); })
    .catch(() => undefined).finally(() => { if (recording.get(key) === work) recording.delete(key); });
  recording.set(key, work);
  return work;
}

export async function listCoachUndosPage(h: AccountHandle, filter: CoachUndoFilter, opts: Opts = {}): Promise<CoachUndoPage> {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(filter)) if (v) params.set(k, v);
  return wholeRequest(async () => {
    const res = await accountFetch(h, `/api/coach/undo?${params}`, { method: "GET", cache: "no-store" }, { fetchImpl: opts.fetchImpl, budget: "undo" });
    if (!res.ok) throw new Error("Could not read the undo records.");
    const body = await accountJson<Partial<CoachUndoPage>>(h, res);
    if (!Array.isArray(body.undos) || (typeof body.next !== "string" && body.next !== null)) throw new Error("Could not read the undo records.");
    return { undos: body.undos, next: body.next };
  });
}

export async function listCoachUndos(h: AccountHandle, filter: Omit<CoachUndoFilter, "before">, opts: Opts = {}): Promise<CoachUndoView[]> {
  const all: CoachUndoView[] = [];
  let before: string | undefined;
  for (let page = 0; page < LIST_PAGES_MAX; page += 1) {
    const result = await listCoachUndosPage(h, { ...filter, before }, opts);
    all.push(...result.undos);
    if (!result.next) return all;
    before = result.next;
  }
  throw new Error("Too many undo records to list in full; narrow the filter and try again.");
}

async function readRecord(h: AccountHandle, actionId: string, opts: Opts): Promise<CoachUndoView | null | undefined> {
  try { return (await listCoachUndos(h, { actionId }, opts))[0] ?? null; }
  catch (error) { if (error instanceof AccountChanged) throw error; return undefined; }
}
async function postUndo(h: AccountHandle, id: string, opts: Opts): Promise<PerformAnswer> {
  try {
    return await wholeRequest(async (): Promise<PerformAnswer> => {
      const res = await accountFetch(h, `/api/coach/undo/${encodeURIComponent(id)}`,
        { method: "POST", cache: "no-store", headers: { "content-type": "application/json" }, body: "{}" },
        { fetchImpl: opts.fetchImpl, budget: "undo" });
      if (res.ok) return { status: "undone" };
      const body = await accountJson<{ error?: string; message?: string } | null>(h, res)
        .catch((e: unknown) => { if (e instanceof AccountChanged) throw e; return null; });
      if (res.status >= 500 || !body?.error) return { status: "unknown" };
      return { status: "refused", code: body.error, reason: UNDO_REFUSAL_COPY[body.error] ?? body.message ?? "Undo did not save." };
    });
  } catch (error) { if (error instanceof AccountChanged) throw error; return { status: "unknown" }; }
}
const syncCall = async (h: AccountHandle, fn: "syncOnce" | "flushOutboxNow") => {
  try { await (await import("@/lib/sync/client"))[fn](h); } catch { /* next sync pass reconciles */ }
};

export const undoViaServer = (h: AccountHandle, actionId: string, hasLocalToken: boolean, opts: Opts & { totalMs?: number } = {}): Promise<UndoPlan> =>
  withTimeout(opts.totalMs ?? UNDO_TOTAL_MS, () => new Error(UNDO_UNCONFIRMED_REASON), () => decide(h, actionId, hasLocalToken, opts));

async function decide(h: AccountHandle, actionId: string, hasLocalToken: boolean, opts: Opts): Promise<UndoPlan> {
  if (isUndoneHere(h, actionId)) return { via: "none" };
  await recording.get(keyOf(h, actionId));
  await flushOne(h, actionId, opts);
  const local = (reason: string): UndoPlan => { if (!hasLocalToken) throw new Error(reason); return { via: "local" }; };
  const done = (view: CoachUndoView, already?: true): UndoPlan => {
    noteUndoneHere(h, actionId);
    void syncCall(h, "syncOnce");
    return { via: "server", record: view, ...(already ? { already } : {}) };
  };
  const pending = pendingFor(h, actionId);
  const record = await readRecord(h, actionId, opts);
  if (record === undefined) {
    if (pending?.maybeStored || hasMark(h, STORED_KEY, actionId)) throw new Error(UNDO_UNCONFIRMED_REASON);
    return local(UNDO_UNCONFIRMED_REASON);
  }
  if (record === null) {
    if (hasMark(h, STORED_KEY, actionId)) throw new Error(UNDO_UNCONFIRMED_REASON);
    return local(UNDO_PHONE_ONLY_REASON);
  }
  if (record.undoneAt) return done(record, true);
  // Water is additive: once a record exists, only the server may undo it.
  if (record.kind === "log_water" && !record.serverUndoable) throw new Error("This water entry can no longer be undone here. Edit the count on Today.");
  if (!record.serverUndoable && !hasLocalToken && record.phoneUndoable && record.token?.kind === record.kind) return { via: "token", token: record.token };
  if (!record.serverUndoable) return local(UNDO_PHONE_ONLY_REASON);
  if (hasLocalToken) await syncCall(h, "flushOutboxNow");

  const perform = async (): Promise<UndoPlan> => {
    const answer = await postUndo(h, record.id, opts);
    if (answer.status === "undone" || (answer.status === "refused" && answer.code === UNDO_ERRORS.alreadyUndone)) {
      return done({ ...record, undoneAt: record.undoneAt ?? new Date().toISOString() }, answer.status === "undone" ? undefined : true);
    }
    if (answer.status === "refused") {
      if (record.kind === "log_water" || answer.code === UNDO_ERRORS.conflict) throw new Error(answer.reason);
      if (LOCAL_OK.has(answer.code)) return local(answer.reason);
    }
    // Re-read after an unconfirmed write; never fall back to local token when outcome is unknown.
    const after = await readRecord(h, actionId, opts);
    if (after?.undoneAt) return done(after, true);
    throw new Error(answer.status === "refused" ? answer.reason : UNDO_UNCONFIRMED_REASON);
  };
  const entryId = record.kind === "log_meal" ? record.target?.entryId : undefined;
  if (entryId === undefined) return perform();
  return inEntryTurn(h, entryId, async () => {
    await assertNoQueuedEdit(h, entryId);
    const plan = await perform();
    if (plan.via === "server") await projectServerUndo(h, plan.record, null);
    return plan;
  });
}

export async function markUndoneLocally(h: AccountHandle, action: { actionId: string; kind: string }, token: object, opts: Opts = {}): Promise<void> {
  noteUndoneHere(h, action.actionId);
  queue(h, { ...pendingFor(h, action.actionId), actionId: action.actionId, kind: action.kind, token, undone: true });
  void flushOne(h, action.actionId, opts).catch(() => undefined);
}
