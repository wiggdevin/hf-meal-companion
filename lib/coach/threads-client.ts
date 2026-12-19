// Client for saved-chat management routes (/api/coach/threads/*).
import { accountFetch, accountHandle, accountJson, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import { isDeadline } from "@/lib/fetch-with-deadline";
import type { ThreadSummary } from "@/lib/coach-client";

export const TITLE_MAX = 80;
export const SEARCH_MIN = 3;
export const SEARCH_MAX = 100;
export type ThreadSearchMatch = { messageId: string; snippet: string; at: string };
export type ThreadSearchHit = { threadId: string; title: string | null; matches: ThreadSearchMatch[] };
export type ThreadsOptions = { fetchImpl?: typeof fetch; account?: AccountHandle; signal?: AbortSignal };

export class ThreadsUnavailable extends Error {
  constructor() { super("Managing chats is not available yet."); this.name = "ThreadsUnavailable"; }
}
export class ThreadsError extends Error {
  constructor(public readonly status: number, message: string) { super(message); this.name = "ThreadsError"; }
}

async function threadRequest(path: string, init: RequestInit, opts: ThreadsOptions, budget: "commit" | "search" | "prefs") {
  const h = opts.account ?? accountHandle();
  try {
    return { h, res: await accountFetch(h, path, { ...init, signal: opts.signal }, { budget, fetchImpl: opts.fetchImpl }) };
  } catch (error) {
    rethrowAccountChanged(error);
    if ((error as { name?: string } | null)?.name === "AbortError") throw error;
    throw new ThreadsError(0, isDeadline(error) ? "That took too long. Try again." : "No connection. Try again.");
  }
}

async function refusal(h: AccountHandle, res: Response): Promise<"missing"> {
  const body = await accountJson<{ error?: string; message?: string }>(h, res).catch((e: unknown) => { rethrowAccountChanged(e); return null; });
  if (res.status === 404 && body?.error === "not_found") return "missing";
  if (res.status === 404 || res.status === 405) throw new ThreadsUnavailable();
  throw new ThreadsError(res.status, body?.message ?? "That did not save. Try again.");
}

const threadPath = (id: string) => `/api/coach/threads/${encodeURIComponent(id)}`;
const deleteAt = async <R extends string>(path: string, done: R, opts: ThreadsOptions): Promise<R | "missing"> => {
  const { h, res } = await threadRequest(path, { method: "DELETE" }, opts, "commit");
  return res.status === 204 || res.ok ? done : refusal(h, res);
};

export const deleteThread = (id: string, opts: ThreadsOptions = {}) => deleteAt(threadPath(id), "deleted", opts);
export const clearThreadMessages = (id: string, opts: ThreadsOptions = {}) => deleteAt(`${threadPath(id)}/messages`, "cleared", opts);

export function cleanTitle(raw: string): string | null {
  const title = raw.replace(/\s+/g, " ").trim();
  return title.length >= 1 && title.length <= TITLE_MAX ? title : null;
}

export async function renameThread(id: string, raw: string, opts: ThreadsOptions = {}): Promise<ThreadSummary> {
  const title = cleanTitle(raw);
  if (!title) throw new ThreadsError(400, `Use 1 to ${TITLE_MAX} characters.`);
  const { h, res } = await threadRequest(threadPath(id), {
    method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ title }),
  }, opts, "commit");
  if (res.ok) {
    const row = await accountJson<Partial<ThreadSummary>>(h, res);
    return { id: row.id ?? id, title: row.title ?? title, kind: row.kind ?? "chat", lastMessageAt: row.lastMessageAt ?? null };
  }
  await refusal(h, res);
  throw new ThreadsError(404, "That chat is no longer available.");
}

export async function countUnreadThreads(opts: ThreadsOptions = {}): Promise<number | null> {
  const { h, res } = await threadRequest("/api/coach/threads/unread", { cache: "no-store" }, opts, "prefs");
  if (res.status === 404) return null;
  if (!res.ok) throw new ThreadsError(res.status, "Could not check for new reviews.");
  const count = (await accountJson<{ unread?: unknown } | null>(h, res))?.unread;
  if (typeof count !== "number" || !Number.isInteger(count) || count < 0) {
    throw new ThreadsError(res.status, "Could not check for new reviews.");
  }
  return count;
}

export async function searchThreads(raw: string, opts: ThreadsOptions = {}): Promise<ThreadSearchHit[]> {
  const q = raw.trim();
  if (q.length < SEARCH_MIN || q.length > SEARCH_MAX) return [];
  const { h, res } = await threadRequest(`/api/coach/threads?q=${encodeURIComponent(q)}`, {}, opts, "search");
  if (!res.ok) {
    if (res.status === 404 || res.status === 405) throw new ThreadsUnavailable();
    throw new ThreadsError(res.status, "Search did not answer. Try again.");
  }
  const body = await accountJson<unknown>(h, res);
  // Older servers ignore `q` and return a plain thread array.
  const results = Array.isArray(body) ? null : (body as { results?: unknown } | null)?.results;
  if (!Array.isArray(results)) throw new ThreadsUnavailable();
  return results.filter((v): v is ThreadSearchHit => !!v && typeof (v as ThreadSearchHit).threadId === "string" && Array.isArray((v as ThreadSearchHit).matches))
    .map((hit) => ({
      threadId: hit.threadId, title: typeof hit.title === "string" ? hit.title : null,
      matches: hit.matches.filter((m) => typeof m?.snippet === "string")
        .map((m) => ({ messageId: String(m.messageId), snippet: m.snippet, at: String(m.at) })),
    }));
}
