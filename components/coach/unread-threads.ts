"use client";
import { useEffect, useSyncExternalStore } from "react";
import { listThreads, type CoachFetchOptions, type ThreadSummary } from "@/lib/coach-client";
import { countUnreadThreads } from "@/lib/coach/threads-client";
import { isCurrent, onAccountGone, onAccountReady, type AccountHandle } from "@/lib/device/account";
export const UNREAD_POLL_GAP_MS = 30_000;
export const UNREAD_SUFFIX = "new weekly review";
export type UnreadThread = Pick<ThreadSummary, "id" | "title" | "kind">;
type State = { account: AccountHandle | null; threads: readonly UnreadThread[] };
type Deps = {
  count: (o: CoachFetchOptions) => Promise<number | null>; list: (o: CoachFetchOptions) => Promise<ThreadSummary[]>; now: () => number;
};
const EMPTY: State = { account: null, threads: [] };
const DEFAULT_DEPS: Deps = { count: countUnreadThreads, list: listThreads, now: () => Date.now() };
let deps: Deps = DEFAULT_DEPS, state: State = EMPTY, tick = 0, lastApplied = -1, users = 0;
let lastPollAt: number | null = null, inFlight: { account: AccountHandle; run: Promise<void> } | null = null;
let stopTracking: (() => void) | null = null;
const listeners = new Set<() => void>(), deliveredAgain = new Set<string>();
const openedAt = new Map<string, number>(), droppedAt = new Map<string, number>(), attempts = new Map<string, number>();
const pending = new Map<string, { thread: UnreadThread | null; sawUnread: boolean }>();
const set = (next: State) => { state = next; for (const l of [...listeners]) l(); };
const sameAccount = (a: AccountHandle | null, b: AccountHandle | null) => !!a && !!b && a.userId === b.userId && a.epoch === b.epoch;
const sameThreads = (a: readonly UnreadThread[], b: readonly UnreadThread[]) =>
  a.length === b.length && a.every((t, i) => t.id === b[i].id && t.title === b[i].title && t.kind === b[i].kind);
const removeThread = (id: string) => {
  if (state.threads.some((t) => t.id === id)) set({ ...state, threads: state.threads.filter((t) => t.id !== id) });
};
const clearStore = () => {
  for (const m of [openedAt, droppedAt, pending, attempts, deliveredAgain]) m.clear();
  lastApplied = -1; lastPollAt = null; inFlight = null;
};
const hidden = () => typeof document !== "undefined" && document.visibilityState === "hidden";
function bindTo(account: AccountHandle | null) {
  if (account ? sameAccount(state.account, account) : state.account === null) return;
  clearStore(); set(account ? { account, threads: [] } : EMPTY);
}
export const beginThreadRead = () => ++tick;
export function noteThreads(threads: unknown, account: AccountHandle | null, startedAt: number): void {
  if (!account || !sameAccount(state.account, account) || !isCurrent(account)) return;
  if (!Array.isArray(threads) || startedAt <= lastApplied) return;
  lastApplied = startedAt;
  const unread: UnreadThread[] = [];
  for (const e of pending.values()) e.thread = null;
  for (const row of threads as Partial<ThreadSummary>[]) {
    if (!row || typeof row.id !== "string" || (droppedAt.get(row.id) ?? -1) > startedAt) continue;
    const thread = { id: row.id, title: typeof row.title === "string" ? row.title : null,
      kind: typeof row.kind === "string" ? row.kind : "chat" };
    const opening = pending.get(row.id);
    if (opening) { opening.thread = row.unread === true ? thread : null; if (row.unread === true) opening.sawUnread = true; continue; }
    const opened = openedAt.get(row.id);
    if (row.unread !== true || (opened ?? -1) > startedAt) continue;
    if (opened !== undefined) deliveredAgain.add(row.id);
    unread.push(thread);
  }
  if (!sameThreads(unread, state.threads)) set({ ...state, threads: unread });
}
export function dropThreadMark(id: string): void {
  const at = ++tick; openedAt.set(id, at); droppedAt.set(id, at);
  deliveredAgain.delete(id); pending.delete(id); attempts.delete(id); removeThread(id);
}
export const isDeliveredAgain = (id: string) => deliveredAgain.has(id) && state.threads.some((t) => t.id === id);
export function beginThreadOpen(id: string): number {
  deliveredAgain.delete(id);
  const attempt = ++tick; attempts.set(id, attempt);
  if (!pending.has(id)) pending.set(id, { thread: state.threads.find((t) => t.id === id) ?? null, sawUnread: false });
  removeThread(id); return attempt;
}
export function settleThreadOpen(id: string, ok: boolean, attempt: number): void {
  if (attempts.get(id) !== attempt) return;
  const opening = pending.get(id); pending.delete(id);
  if (ok) { openedAt.set(id, ++tick); removeThread(id); if (opening?.sawUnread) void relist(); return; }
  if (opening?.thread && !state.threads.some((t) => t.id === id)) set({ ...state, threads: [...state.threads, opening.thread] });
}
async function checkUnread(account: AccountHandle, background = false) {
  const counted = beginThreadRead();
  if (!(await deps.count({ account }))) { noteThreads([], account, counted); return; }
  if (background && hidden()) { lastPollAt = null; return; }
  const listed = beginThreadRead(); noteThreads(await deps.list({ account }), account, listed);
}
export function pollUnread(): Promise<void> {
  const account = state.account;
  if (!account || hidden() || !isCurrent(account)) return Promise.resolve();
  if (inFlight && sameAccount(inFlight.account, account)) return inFlight.run;
  const at = deps.now();
  if (lastPollAt !== null && at - lastPollAt < UNREAD_POLL_GAP_MS) return Promise.resolve();
  lastPollAt = at;
  const entry = { account, run: Promise.resolve() }; inFlight = entry;
  entry.run = (async () => {
    try { await checkUnread(account, true); } catch { /* leave marks intact */ }
    finally { if (inFlight === entry) inFlight = null; }
  })();
  return entry.run;
}
async function relist() {
  if (state.account && isCurrent(state.account)) { try { await checkUnread(state.account); } catch { /* next poll retries */ } }
}
export function startUnreadTracking(): () => void {
  if (++users === 1) {
    const ready = onAccountReady((a) => { bindTo(a); void pollUnread(); }), gone = onAccountGone(() => bindTo(null));
    const visible = () => { if (!hidden()) void pollUnread(); };
    document.addEventListener("visibilitychange", visible);
    stopTracking = () => { ready(); gone(); document.removeEventListener("visibilitychange", visible); };
  }
  let stopped = false;
  return () => { if (!stopped) { stopped = true; if (--users === 0) { stopTracking?.(); stopTracking = null; } } };
}
export function subscribeUnread(listener: () => void): () => void { listeners.add(listener); return () => { listeners.delete(listener); }; }
export const useUnreadThreads = () => useSyncExternalStore(subscribeUnread, () => state.threads, () => EMPTY.threads);
export const useHasUnread = () => useUnreadThreads().length > 0;
export const useUnreadTracking = () => { useEffect(() => startUnreadTracking(), []); };
export function resetUnreadForTests(next: Partial<Deps> = {}): void {
  deps = { ...DEFAULT_DEPS, ...next }; stopTracking?.(); stopTracking = null; users = 0;
  clearStore(); state = EMPTY; listeners.clear();
}
