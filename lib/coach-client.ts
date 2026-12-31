"use client";
/** Browser side of coach: live turns (never queued), transcript cache, and draft conversion. */
import type { DraftItem, ProposeResponse } from "@/lib/capture/types";
import { noteRulesAnswer } from "@/lib/foods/rules-epoch";
import type { RulesStamp } from "@/lib/foods/world/rules-stamp";
import { DEADLINES, isDeadline } from "@/lib/fetch-with-deadline";
import { COACH_STREAM_TYPE, parseStreamEvent } from "@/lib/coach/stream-events";
import { mark, markMs, measure, newRunId } from "@/lib/timing";
import type { CoachAction } from "@/lib/coach/actions";
import type { CoachAttachment } from "@/lib/coach/attachments";
import type { UndoToken } from "@/lib/coach/apply-client";
import type { CoachMessageView } from "@/lib/coach/message-view";
import type { CoachUndoCard } from "@/lib/coach/undo-types";
import type { CoachDraft, CoachTurnRequest, CoachTurnResponse } from "@/lib/coach/types";
import { jsonInit } from "@/lib/client-http";
import { accountFetch, accountHandle, accountJson, accountKey, assertCurrent, isCurrent, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import { ASSISTANT_NAME } from "@/lib/brand";
import { formatUserError, parseRetryAfterHeader } from "@/lib/errors/user-message";
export const CACHE_PREFIX = "coach:", CACHE_LIMIT = 50;
export const NO_CONNECTION_COPY = `No connection to ${ASSISTANT_NAME}.`;
export type CachedMessage = Omit<CoachMessageView, "createdAt"> & { createdAt?: string };
export type CachedAction = {
  action: CoachAction; status: "proposed" | "pending" | "applied" | "failed" | "undoing" | "undone" | "dismissed";
  reason?: string; token?: UndoToken; messageId: string | null; fastPath?: boolean; confirmed?: true; /** What the card said is on Avoid when they confirmed. */ named?: readonly string[];
  source?: { messageId: string; cardIndex: number }; rules?: RulesStamp; serverUndoable?: boolean;
  server?: { card: CoachUndoCard; createdAt: string; what?: string }; nutritionUnchecked?: true; notices?: string[]; already?: true;
  /** It failed, and a newer change took a part of it: it cannot be tried again. */
  closed?: true;
};
export type CachedThread = { messages: CachedMessage[]; actions: CachedAction[] };
export type ThreadSummary = { id: string; title: string | null; kind: string; lastMessageAt: string | null; unread?: boolean };
export type HistoryEvidence = { id: string; threadId: string; seq: number; role: "user" | "assistant"; excerpt: string; createdAt: string; title: string };
export type ThreadPage = { thread: ThreadSummary; messages: CachedMessage[]; cleared: boolean };
export type CoachFetchOptions = { fetchImpl?: typeof fetch; account?: AccountHandle };
export type CoachTurnOptions = CoachFetchOptions & { onDraft?: (text: string) => void };
export type CoachClientTurnResponse = Omit<CoachTurnResponse, "messages"> & { messages: CoachMessageView[] };
export type CoachAttachmentTurnRequest = CoachTurnRequest & { text: ""; attachment: CoachAttachment };
const fallbackStorage: Storage = (() => {
  const map = new Map<string, string>();
  return {
    get length() { return map.size; }, key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, String(v)); },
    removeItem: (k: string) => { map.delete(k); }, clear: () => { map.clear(); },
  } as Storage;
})();
const cacheStorage = (): Storage => {
  try { if (typeof localStorage !== "undefined" && localStorage) return localStorage; } catch { /* blocked */ }
  try { (globalThis as { localStorage?: Storage }).localStorage = fallbackStorage; } catch { /* frozen */ }
  return fallbackStorage;
};
cacheStorage();
export class CoachError extends Error {
  constructor(public readonly status: number, public readonly code: string, message: string, public readonly retryAfterSeconds: number | null = null) {
    super(message); this.name = "CoachError";
  }
}
const timedOutError = () => new CoachError(503, "timeout", `${ASSISTANT_NAME} did not answer in time. Try again.`);
const toCoachError = (status: number, body: { error?: string; message?: string; retryAfterSeconds?: number }, retryAfter: number | null) => {
  const code = body.error ?? "http_error";
  return new CoachError(status, code, formatUserError({
    status, code, message: body.message, retryAfterSeconds: retryAfter, subject: ASSISTANT_NAME, fallback: `${ASSISTANT_NAME} couldn't finish that request. Try again.`,
  }), retryAfter);
};
export const cacheKey = (h: AccountHandle, threadId: string): string => accountKey(h, `${CACHE_PREFIX}${threadId}`);
export function readCache(h: AccountHandle | null, threadId: string): CachedThread {
  if (h === null || !isCurrent(h)) return { messages: [], actions: [] };
  try {
    const raw = cacheStorage().getItem(cacheKey(h, threadId));
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    if (Array.isArray(parsed)) return { messages: parsed as CachedMessage[], actions: [] };
    if (parsed !== null && typeof parsed === "object") {
      const c = parsed as Partial<CachedThread>;
      return { messages: Array.isArray(c.messages) ? c.messages : [], actions: Array.isArray(c.actions) ? c.actions : [] };
    }
  } catch { /* corrupt or unavailable storage */ }
  return { messages: [], actions: [] };
}
export function writeCache(h: AccountHandle | null, threadId: string, cached: CachedThread): void {
  if (h === null) return;
  assertCurrent(h);
  try {
    const messages = cached.messages.slice(-CACHE_LIMIT), ids = new Set(messages.map((m) => m.id));
    cacheStorage().setItem(cacheKey(h, threadId), JSON.stringify({ messages, actions: cached.actions.filter((a) => a.messageId === null || ids.has(a.messageId)) }));
  } catch { /* quota or private mode */ }
}
async function guardDeadline<T>(fn: () => Promise<T>): Promise<T> {
  try { return await fn(); }
  catch (e) { rethrowAccountChanged(e); if (isDeadline(e)) throw timedOutError(); throw e; }
}
const sendCoach = (h: AccountHandle, url: string, init: RequestInit, fetchImpl?: typeof fetch) =>
  guardDeadline(() => accountFetch(h, url, init, { budget: "coach", fetchImpl }));
async function settle<T>(h: AccountHandle, res: Response): Promise<T> {
  if (res.ok) return guardDeadline(() => accountJson<T>(h, res));
  let body: { error?: string; message?: string; retryAfterSeconds?: number } = {};
  try { body = (await accountJson<typeof body>(h, res)) ?? {}; }
  catch (e) { rethrowAccountChanged(e); if (isDeadline(e)) throw timedOutError(); }
  throw toCoachError(res.status, body, body.retryAfterSeconds ?? parseRetryAfterHeader(res.headers.get("retry-after")) ?? null);
}
async function call<T>(url: string, init: RequestInit = {}, opts: CoachFetchOptions = {}): Promise<T> {
  const h = opts.account ?? accountHandle();
  return settle<T>(h, await sendCoach(h, url, init, opts.fetchImpl));
}
async function callStream<T>(url: string, init: RequestInit, opts: CoachTurnOptions, onDraft: (text: string) => void): Promise<T> {
  const h = opts.account ?? accountHandle(), startedAt = Date.now();
  const headers = new Headers(init.headers);
  headers.set("accept", `${COACH_STREAM_TYPE}, application/json`);
  const res = await sendCoach(h, url, { ...init, headers }, opts.fetchImpl);
  if (!res.ok || !(res.headers.get("content-type") ?? "").startsWith(COACH_STREAM_TYPE) || !res.body) return settle<T>(h, res);
  const reader = res.body.getReader(), decoder = new TextDecoder();
  let timer: ReturnType<typeof setTimeout> | undefined, buffered = "";
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(timedOutError()), Math.max(0, DEADLINES.coach - (Date.now() - startedAt)));
  });
  void late.catch(() => undefined);
  try {
    for (;;) {
      const { done, value } = await Promise.race([reader.read(), late]);
      buffered += decoder.decode(value, { stream: !done });
      const lines = buffered.split("\n");
      buffered = done ? "" : lines.pop() ?? "";
      for (const line of lines) {
        const event = parseStreamEvent(line);
        if (!event) continue;
        assertCurrent(h);
        if (event.t === "draft") { onDraft(event.text); continue; }
        if (event.t === "turn") return event.body as T;
        throw toCoachError(event.status, event.body, event.body.retryAfterSeconds ?? null);
      }
      if (done) throw timedOutError();
    }
  } catch (e) {
    rethrowAccountChanged(e);
    throw e instanceof CoachError ? e : timedOutError();
  } finally { clearTimeout(timer); reader.cancel().catch(() => undefined); }
}
const nowMs = () => (typeof globalThis.performance?.now === "function" ? globalThis.performance.now() : Date.now());
const deviceTz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch { return "UTC"; } };
async function postMeasuredTurn(req: CoachTurnRequest | CoachAttachmentTurnRequest, start: "sent" | "attach", opts: CoachTurnOptions): Promise<CoachClientTurnResponse> {
  const account = opts.account ?? accountHandle(), startedAt = nowMs(), init = jsonInit("POST", withHerClock(req));
  mark("coach-turn", start);
  let firstText: number | null = null;
  const response = opts.onDraft
    ? await callStream<CoachClientTurnResponse>("/api/coach", init, { ...opts, account }, (text) => {
      if (firstText === null && text.trim() !== "") firstText = nowMs() - startedAt;
      opts.onDraft!(text);
    }) : await call<CoachClientTurnResponse>("/api/coach", init, { ...opts, account });
  noteRulesAnswer(response.rules, account.userId);
  const elapsed = nowMs() - startedAt;
  markMs("coach-turn", "first-text", firstText ?? elapsed); markMs("coach-turn", "reply-done", elapsed);
  if (response.timings) { markMs("coach-turn", "model", response.timings.model); markMs("coach-turn", "ground", response.timings.ground); }
  measure("coach-turn", newRunId());
  return response;
}
export const postTurn = (req: CoachTurnRequest, opts: CoachTurnOptions = {}) => postMeasuredTurn(req, "sent", opts);
export const postAttachmentTurn = (req: CoachAttachmentTurnRequest, opts: CoachFetchOptions = {}) => postMeasuredTurn(req, "attach", opts);
export const withHerClock = <T extends CoachTurnRequest>(req: T, at: Date = new Date()): T & Required<Pick<CoachTurnRequest, "now" | "tz">> =>
  ({ ...req, now: req.now ?? at.toISOString(), tz: req.tz ?? deviceTz() }) as T & Required<Pick<CoachTurnRequest, "now" | "tz">>;
/** Recent local entries for the date so delete/move actions can target entries not yet synced. */
export function recentEntriesFor(
  date: string, tz: string, load: () => { days: Record<string, { extras?: { id: string; name: string; at: string }[] }> },
): CoachTurnRequest["recentEntries"] {
  try {
    const clock = (at: string) => {
      try { return new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(at)); }
      catch { return at.slice(11, 16); }
    };
    return (load().days[date]?.extras ?? []).slice(-20).map((e) => ({ entryId: e.id, what: `${e.name} at ${clock(e.at)}`.slice(0, 120) }));
  } catch { return undefined; }
}
export const listThreads = (opts: CoachFetchOptions = {}): Promise<ThreadSummary[]> => call<ThreadSummary[]>("/api/coach/threads", {}, opts);
export async function readHistoryEvidence(
  sources: readonly { threadId: string; id: string; matchTerms?: string[] }[], opts: CoachFetchOptions = {},
): Promise<HistoryEvidence[]> {
  return (await call<{ sources: HistoryEvidence[] }>("/api/coach/history-sources",
    jsonInit("POST", { sources: sources.slice(0, 4).map((s) => ({ threadId: s.threadId, messageId: s.id, matchTerms: s.matchTerms ?? [] })) }), opts)).sources;
}
export const getThread = (id: string, { limit }: { limit?: number } = {}, opts: CoachFetchOptions = {}): Promise<ThreadPage> =>
  call(`/api/coach/threads/${id}${limit === undefined ? "" : `?limit=${limit}`}`, {}, opts);
export const fetchOlder = (id: string, before: number, limit: number, opts: CoachFetchOptions = {}): Promise<ThreadPage> =>
  call(`/api/coach/threads/${id}?${new URLSearchParams({ before: String(before), limit: String(limit) })}`, {}, opts);
export const draftToProposeResponse = (draft: CoachDraft, method: "text" = "text"): ProposeResponse => ({
  draftId: draft.draftId, method, notes: [], spend: { usedToday: 0, softCap: 0 },
  items: draft.items.map((row, seq): DraftItem => ({
    seq, label: row.name, foodRefId: row.foodRefId, catalogFoodRevisionId: row.catalogFoodRevisionId,
    grams: row.grams, qty: 1, unit: "g", portionId: null, confidence: 1,
    policy: { verdict: row.verdict ?? "allowed" }, alternatives: [], autoResolved: true,
  })),
});
