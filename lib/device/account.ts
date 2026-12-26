// Account binding, epoch fencing, and x-smc-account fetch wrappers so stale work cannot cross accounts.
import { DEADLINES, DeadlineExceeded, fetchWithDeadline, type Budget } from "@/lib/fetch-with-deadline";

export type AccountHandle = Readonly<{ userId: string; epoch: number }>;
export class AccountNotBound extends Error {
  constructor() { super("No account is bound on this device."); this.name = "AccountNotBound"; }
}
export class AccountChanged extends Error {
  constructor() { super("The account changed while this work was running."); this.name = "AccountChanged"; }
}

export const ACCOUNT_HEADER = "x-smc-account";
export const SESSION_CHECK_EVENT = "smc:session-check";
export const ACCOUNT_KEY_PREFIX = "smc:u:";
export const accountKey = (h: AccountHandle, name: string): string => `${ACCOUNT_KEY_PREFIX}${h.userId}:${name}`;

let [epoch, activity] = [0, 0];
let bound: string | null = null;
let [ready, closing] = [false, false];
const readyListeners = new Set<(h: AccountHandle) => void>();
const goneListeners = new Set<(h: AccountHandle) => void>();
const snapshot = (): AccountHandle | null => (bound === null ? null : { userId: bound, epoch });

export function unbindAccount(): AccountHandle | null {
  const previous = snapshot();
  epoch += 1; bound = null; ready = false; closing = false;
  if (previous) for (const fn of [...goneListeners]) fn(previous);
  return previous;
}

/** Closes new work (`accountHandle` throws) while keeping the account bound so in-flight work can finish. */
export function closeAccount(): void {
  const h = snapshot();
  if (!h || closing) return;
  closing = true; ready = false;
  for (const fn of [...goneListeners]) fn(h);
}

export const isAccountClosing = (): boolean => closing;
export const accountActivity = (): number => activity;
export const currentAccountOrNull = (): AccountHandle | null => snapshot();
export const isAccountReady = (): boolean => ready && bound !== null;

export function bindAccount(userId: string): AccountHandle {
  if (bound === userId) return { userId, epoch };
  if (bound !== null) unbindAccount();
  epoch += 1; bound = userId; ready = false; closing = false;
  return { userId, epoch };
}

export function accountHandle(): AccountHandle {
  const h = snapshot();
  if (!h) throw new AccountNotBound();
  if (closing) throw new AccountChanged();
  return h;
}

export const isCurrent = (h: AccountHandle): boolean => { activity += 1; return h.epoch === epoch && h.userId === bound; };
export const assertCurrent = (h: AccountHandle): void => { if (!isCurrent(h)) throw new AccountChanged(); };
export const rethrowAccountChanged = (e: unknown): void => { if (e instanceof AccountChanged) throw e; };

export function markAccountReady(h: AccountHandle): void {
  assertCurrent(h);
  if (closing) throw new AccountChanged();
  if (ready) return;
  ready = true;
  for (const fn of [...readyListeners]) fn(h);
}

export function onAccountReady(fn: (h: AccountHandle) => void): () => void {
  readyListeners.add(fn);
  const h = snapshot();
  if (ready && h) fn(h);
  return () => { readyListeners.delete(fn); };
}
export function onAccountGone(fn: (h: AccountHandle) => void): () => void {
  goneListeners.add(fn);
  return () => { goneListeners.delete(fn); };
}

async function withinRemaining<T>(work: Promise<T>, budget: Budget | undefined, started: number): Promise<T> {
  if (!budget) return work;
  const left = DEADLINES[budget] - (Date.now() - started);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const over = new Promise<never>((_r, reject) => { timer = setTimeout(() => reject(new DeadlineExceeded(budget, DEADLINES[budget])), Math.max(0, left)); });
  void work.catch(() => undefined);
  try { return await Promise.race([work, over]); } finally { clearTimeout(timer); }
}

async function isAccountMismatch(res: Response): Promise<boolean> {
  try { return ((await res.clone().json()) as { error?: unknown } | null)?.error === "account_mismatch"; } catch { return false; }
}

/** Sole client entry point for `/api/` calls: checks handle before/after and sends `x-smc-account`. */
export async function accountFetch(
  h: AccountHandle, input: string, init: RequestInit = {}, opts: { budget?: Budget; fetchImpl?: typeof fetch } = {},
): Promise<Response> {
  assertCurrent(h);
  const started = Date.now();
  const headers = new Headers(init.headers);
  headers.set(ACCOUNT_HEADER, h.userId);
  const next: RequestInit = { ...init, headers };
  const res = await (opts.budget ? fetchWithDeadline(opts.budget, input, next, { fetchImpl: opts.fetchImpl }) : (opts.fetchImpl ?? fetch)(input, next));
  assertCurrent(h);
  if (res.status === 409 && (await withinRemaining(isAccountMismatch(res), opts.budget, started))) {
    if (typeof window !== "undefined") window.dispatchEvent(new Event(SESSION_CHECK_EVENT));
    throw new AccountChanged();
  }
  return res;
}

/** For the last call before a sign-out: the account is not bound any more, so there is no handle. The server still refuses it when the session is somebody else's. */
export const leavingFetch = (userId: string, input: string, init: RequestInit): Promise<Response> => {
  const headers = new Headers(init.headers);
  headers.set(ACCOUNT_HEADER, userId);
  return fetch(input, { ...init, headers });
};

export const accountJson = async <T>(h: AccountHandle, res: Response): Promise<T> => { const b = (await res.json()) as T; assertCurrent(h); return b; };
export const accountText = async (h: AccountHandle, res: Response): Promise<string> => { const b = await res.text(); assertCurrent(h); return b; };
export const accountBlob = async (h: AccountHandle, res: Response): Promise<Blob> => { const b = await res.blob(); assertCurrent(h); return b; };
