/** Coach thread and message storage (`coach_threads` / `coach_messages`). */
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";
import { isRecord } from "@/lib/server/coach-helpers";
import { fetchAllRows } from "@/lib/server/paged-read";
import { groundedCoachActionSchema, type CoachAction } from "@/lib/coach/actions";
import type { MemoryOp } from "@/lib/coach/account-memory";
import { MEMORY_MESSAGES, renderPendingDraft, type HistoryMessage } from "@/lib/coach/history";
import { askedLine } from "@/lib/coach/blocks/show-card";
import type { ComposedMeal } from "@/lib/coach/compose";
import type { Intent } from "@/lib/coach/intent";
import { wordsOf } from "@/lib/coach/source";
import type { CoachSuggestion, CoachTurnResponse } from "@/lib/coach/types";
import { messageProvenance, toMessageView } from "@/lib/coach/message-view";
import { calendarEventsLine } from "@/lib/coach/blocks/calendar-events";
import { postDraftLine } from "@/lib/coach/blocks/post-draft";
import { productsLine } from "@/lib/coach/blocks/products";
import { logDraftBlockV1Schema, type LogDraftBlockV1 } from "@/lib/coach/ui-blocks";
import { parseRulesStamp, type RulesStamp } from "@/lib/foods/world/rules-stamp";
import { BY_APP } from "@/lib/provenance";

export type MessageRow = {
  id: string; thread_id: string; user_id: string; role: "user" | "assistant";
  content: string; seq: number; tool_calls: unknown; policy_checks: unknown;
  deflected: boolean; model_id: string | null; ai_call_id: string | null;
};
export type ThreadSummaryRow = { id: string; title: string | null; kind: string; last_message_at: string | null };
export type ThreadSearchMatch = { messageId: string; snippet: string; at: string };
export type ThreadSearchResult = { threadId: string; title: string | null; matches: ThreadSearchMatch[] };
type ReplayMsg = { id: string; thread_id?: string; role: "user" | "assistant"; content: string; seq: number;
  tool_calls: unknown; created_at?: string | null; model_id?: string | null; ai_call_id?: string | null; deflected?: boolean | null };

export const CONVERSATION_KINDS = ["chat", "weekly_review"] as const;
export const INCOMPLETE_TURN_WINDOW_MS = 60_000, INCOMPLETE_TURN_REPLY = "I could not finish that one. Ask me again.";
const IN_PROGRESS = "Still working on that one. Try again in a moment.";
const SEARCH_THREAD_LIMIT = 20, SEARCH_MATCHES_PER_THREAD = 3, SEARCH_PARALLEL = 4;
export function view(row: MessageRow) {
  const provenance = messageProvenance(row);
  return { id: row.id, role: row.role, content: row.content, seq: row.seq, ...(provenance ? { provenance } : {}) };
}
export function replayActions(toolCalls: unknown): CoachAction[] {
  if (!isRecord(toolCalls) || !Array.isArray(toolCalls.actions)) return [];
  return toolCalls.actions.flatMap((a) => { const p = groundedCoachActionSchema.safeParse(a); return p.success ? [p.data] : []; });
}
function replayCards(tc: unknown): { suggestions: CoachSuggestion[]; composed: ComposedMeal[]; fastPath?: true; intent?: Intent; rules?: RulesStamp | null } {
  if (!isRecord(tc)) return { suggestions: [], composed: [] };
  const composed = Array.isArray(tc.composed) ? tc.composed as ComposedMeal[]
    : tc.composed && typeof tc.composed === "object" ? [tc.composed as ComposedMeal] : [];
  return {
    suggestions: Array.isArray(tc.suggestions) ? tc.suggestions as CoachSuggestion[] : [], composed,
    ...(tc.fastPath === true ? { fastPath: true as const } : {}),
    ...(typeof tc.intent === "string" ? { intent: tc.intent as Intent } : {}),
    ...(tc.rules === undefined ? {} : { rules: parseRulesStamp(tc.rules) }),
  };
}
export const threadAcceptsTurn = (requested: "chat" | "plan", actual: string): boolean =>
  requested === "plan" ? actual === "plan" : (CONVERSATION_KINDS as readonly string[]).includes(actual);
export async function assertChatCapacity(client: SupabaseClient, userId: string): Promise<void> {
  const { count, error } = await client.from("coach_threads").select("id", { count: "exact", head: true })
    .eq("user_id", userId).eq("kind", "chat").is("deleted_at", null);
  if (error) throw new HttpError(503, "history_unavailable", "Could not check saved chats. Try again.");
  if (count !== null && count >= 8) throw new HttpError(409, "chat_limit", "You have eight chats. Continue an existing chat.");
}

/** Loads a stored turn pair for replay; throws on foreign thread/kind or an in-flight half turn. */
export async function loadTurnPair(
  client: SupabaseClient, userId: string, messageId: string,
  opts: { scope?: { threadId: string | null; kind: "chat" | "plan" }; chatOnly?: boolean; strictRead?: boolean; admin?: SupabaseClient } = {},
): Promise<{ threadId: string; messages: ReplayMsg[]; assistant: ReplayMsg } | null> {
  const first = await client.from("coach_messages").select("id, thread_id, role, content, seq, created_at")
    .eq("user_id", userId).eq("id", messageId).maybeSingle();
  if (opts.strictRead && first.error) throw new HttpError(500, "internal", "Could not read the saved turn.");
  const row = first.data as { id: string; thread_id: string; role: "user"; content: string; seq: number; created_at?: string | null } | null;
  if (!row) return null;
  if (row.role !== "user") throw new HttpError(404, "not_found", "No such turn.");
  if (opts.scope) {
    if (opts.scope.threadId !== null && opts.scope.threadId !== row.thread_id) throw new HttpError(404, "not_found", "No such thread.");
    const { data: thread, error: threadError } = await client.from("coach_threads").select("id, kind")
      .eq("id", row.thread_id).eq("user_id", userId).is("deleted_at", null).maybeSingle();
    if (threadError) throw new HttpError(503, "history_unavailable", "Could not read the saved turn.");
    const kind = (thread as { kind: string } | null)?.kind;
    if (!kind || (opts.chatOnly ? kind !== "chat" : !threadAcceptsTurn(opts.scope.kind, kind))) {
      throw new HttpError(404, "not_found", "No such thread.");
    }
  }
  const rest = await client.from("coach_messages")
    .select("id, role, content, seq, tool_calls, model_id, ai_call_id, deflected")
    .eq("thread_id", row.thread_id).gte("seq", row.seq).order("seq", { ascending: true });
  if (opts.strictRead && rest.error) throw new HttpError(500, "internal", "Could not read the saved turn.");
  // Only this turn's user row and the reply at seq + 1; never borrow a later turn's reply.
  const messages = ((rest.data ?? []) as ReplayMsg[]).filter((m) => m.seq === row.seq || m.seq === row.seq + 1);
  let assistant = messages.find((m) => m.role === "assistant" && m.seq === row.seq + 1);
  if (!assistant) {
    if ((row.created_at ? Date.now() - Date.parse(row.created_at) : Infinity) < INCOMPLETE_TURN_WINDOW_MS) {
      throw new HttpError(503, "in_progress", IN_PROGRESS);
    }
    const unsaved: ReplayMsg = { id: `${row.id}-incomplete`, role: "assistant", content: INCOMPLETE_TURN_REPLY,
      seq: row.seq + 1, tool_calls: { provenance: BY_APP } };
    if (!opts.admin || messages.some((m) => m.seq === row.seq + 1)) assistant = unsaved;
    else {
      const saved = { ...unsaved, id: randomUUID() };
      const { error } = await opts.admin.from("coach_messages").insert({ ...saved, thread_id: row.thread_id,
        user_id: userId, policy_checks: [], deflected: false, model_id: null, ai_call_id: null });
      if (error && (error as { code?: string }).code !== "23505") throw new HttpError(503, "in_progress", IN_PROGRESS);
      assistant = error ? unsaved : saved;
    }
    messages.splice(0, messages.length, ...messages.filter((m) => m.seq === row.seq), assistant);
  }
  return { threadId: row.thread_id, messages, assistant };
}

export async function storedTurn(
  client: SupabaseClient, admin: SupabaseClient, userId: string, messageId: string,
  model: CoachTurnResponse["model"], scope?: { threadId: string | null; kind: "chat" | "plan" },
): Promise<CoachTurnResponse | null> {
  const loaded = await loadTurnPair(client, userId, messageId, { scope, admin });
  if (!loaded) return null;
  const replayed = replayCards(loaded.assistant.tool_calls);
  const provenance = messageProvenance(loaded.assistant);
  return {
    threadId: loaded.threadId, actions: replayActions(loaded.assistant.tool_calls),
    suggestions: replayed.suggestions, composed: replayed.composed,
    ...(replayed.fastPath ? { fastPath: replayed.fastPath } : {}),
    ...(replayed.intent ? { intent: replayed.intent } : {}),
    ...(replayed.rules === undefined ? {} : { rules: replayed.rules }),
    messages: loaded.messages.map(toMessageView), draft: null, deflected: false, toolsUsed: [], model,
    ...(provenance ? { provenance } : {}),
  };
}

/** Reserves a new id without inserting; existing ids are verified under RLS before model work. */
export async function resolveThread(
  client: SupabaseClient, userId: string, threadId: string | null, newId: () => string, kind: "chat" | "plan" = "chat",
): Promise<string> {
  if (!threadId) return newId();
  const { data } = await client.from("coach_threads").select("id, kind")
    .eq("id", threadId).eq("user_id", userId).is("deleted_at", null).maybeSingle();
  if (!data || !threadAcceptsTurn(kind, (data as { kind: string }).kind)) throw new HttpError(404, "not_found", "No such thread.");
  return threadId;
}

function findPendingDraft(rows: readonly { tool_calls: unknown }[], messages: readonly HistoryMessage[]): string | null {
  const loggedRefs = new Set<string>();
  const loggedNames = new Set<string>();
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const tc = rows[i].tool_calls;
    const block = isRecord(tc) && Array.isArray(tc.blocks)
      ? tc.blocks.map((raw) => logDraftBlockV1Schema.safeParse(raw)).find((p) => p.success && p.data.status === "pending")?.data as LogDraftBlockV1 | undefined
      : undefined;
    if (block) {
      const d = block.draft;
      const refs = "match" in d ? [d.match.foodRefId] : d.items.flatMap((it) => it.foodRefId ? [it.foodRefId] : []);
      const names = "match" in d ? [d.match.description.toLowerCase()] : d.items.map((it) => it.label.toLowerCase());
      if (!refs.some((r) => loggedRefs.has(r)) && !names.some((n) => loggedNames.has(n))) return renderPendingDraft(block);
    }
    for (const a of messages[i].actions ?? []) {
      if (a.kind !== "log_meal" || a.confirm) continue;
      for (const it of a.items) { loggedRefs.add(it.foodRefId); loggedNames.add(it.name.toLowerCase()); }
    }
  }
  return null;
}

export async function threadHistory(
  client: SupabaseClient, threadId: string | null,
): Promise<{ summary: string | null; messages: HistoryMessage[]; pendingDraft: string | null }> {
  if (!threadId) return { summary: null, messages: [], pendingDraft: null };
  const [thread, rows] = await Promise.all([
    client.from("coach_threads").select("summary").eq("id", threadId).maybeSingle(),
    client.from("coach_messages").select("role, content, seq, tool_calls, deflected")
      .eq("thread_id", threadId).order("seq", { ascending: false }).limit(MEMORY_MESSAGES),
  ]);
  const sorted = ((rows.data ?? []) as { role: "user" | "assistant"; content: string; seq: number; tool_calls: unknown; deflected?: boolean | null }[])
    .slice().sort((a, b) => a.seq - b.seq);
  const refused = new Set(sorted.flatMap((r) => r.deflected === true ? [r.seq - 1, r.seq] : []));
  const messages = sorted.map((r) => {
    const asked = isRecord(r.tool_calls) ? askedLine(r.tool_calls.blocks) : null;
    const card = isRecord(r.tool_calls) ? calendarEventsLine(r.tool_calls.blocks) ?? postDraftLine(r.tool_calls.blocks) ?? productsLine(r.tool_calls.blocks) : null;
    return { role: r.role, content: r.content, actions: replayActions(r.tool_calls), ...(asked ? { asked } : {}), ...(card ? { card } : {}),
      ...(refused.has(r.seq) ? { refused: true as const } : {}) };
  });
  return { summary: (thread.data as { summary?: string | null } | null)?.summary ?? null,
    messages, pendingDraft: findPendingDraft(sorted, messages) };
}
export async function nextSeq(client: SupabaseClient, threadId: string): Promise<number> {
  const { data } = await client.from("coach_messages").select("seq")
    .eq("thread_id", threadId).order("seq", { ascending: false }).limit(1).maybeSingle();
  return ((data as { seq: number } | null)?.seq ?? 0) + 1;
}
export async function lastAiCallId(admin: SupabaseClient, userId: string, purpose: string | readonly string[]): Promise<string | null> {
  const { data } = await admin.from("ai_calls").select("id").eq("user_id", userId)
    .in("purpose", typeof purpose === "string" ? [purpose] : [...purpose]).eq("status", "ok")
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  return (data as { id: string } | null)?.id ?? null;
}
function convError(err: unknown, data: unknown, action: string): void {
  if (err) throw new HttpError(500, "internal", `Could not ${action} the thread.`);
  if (!data) throw new HttpError(404, "not_found", "No such thread.");
}
export async function deleteChatThread(client: SupabaseClient, userId: string, threadId: string): Promise<void> {
  const { data, error } = await client.from("coach_threads").update({ deleted_at: new Date().toISOString() })
    .eq("user_id", userId).eq("id", threadId).in("kind", CONVERSATION_KINDS).is("deleted_at", null).select("id").maybeSingle();
  convError(error, data, "delete");
}
export async function clearChatThread(client: SupabaseClient, userId: string, threadId: string): Promise<void> {
  const { data, error } = await client.from("coach_threads").select("id")
    .eq("user_id", userId).eq("id", threadId).in("kind", CONVERSATION_KINDS).is("deleted_at", null).maybeSingle();
  convError(error, data, "read");
  const del = await client.from("coach_messages").delete().eq("user_id", userId).eq("thread_id", threadId);
  const upd = !del.error ? await client.from("coach_threads").update({ summary: null, last_message_at: null, unread_at: null })
    .eq("user_id", userId).eq("id", threadId) : del;
  if (del.error || upd.error) throw new HttpError(500, "internal", "Could not clear the chat.");
}
export async function renameChatThread(
  client: SupabaseClient, userId: string, threadId: string, title: string,
): Promise<{ id: string; title: string | null; kind: string; lastMessageAt: string | null }> {
  const { data, error } = await client.from("coach_threads").update({ title })
    .eq("user_id", userId).eq("id", threadId).in("kind", CONVERSATION_KINDS).is("deleted_at", null)
    .select("id, title, kind, last_message_at").maybeSingle();
  convError(error, data, "rename");
  const r = data as ThreadSummaryRow;
  return { id: r.id, title: r.title, kind: r.kind, lastMessageAt: r.last_message_at };
}
export function searchSnippet(content: string, q: string): string {
  const clean = content.replace(/\s+/g, " ").trim();
  if (clean.length <= 120) return clean;
  const lower = clean.toLocaleLowerCase("en-US");
  const hits = q.toLocaleLowerCase("en-US").split(/\s+/).filter(Boolean).map((w) => lower.indexOf(w)).filter((i) => i >= 0);
  const start = Math.max(0, Math.min((hits.length ? Math.min(...hits) : 0) - 40, clean.length - 120));
  return `${start > 0 ? "…" : ""}${clean.slice(start, start + 120).trim()}${start + 120 < clean.length ? "…" : ""}`;
}
export async function searchChatThreads(client: SupabaseClient, userId: string, q: string): Promise<ThreadSearchResult[]> {
  let threads: { id: string; title: string | null; last_message_at: string | null }[];
  try {
    threads = await fetchAllRows((from, to) => client.from("coach_threads").select("id, title, last_message_at")
      .eq("user_id", userId).eq("kind", "chat").is("deleted_at", null)
      .order("last_message_at", { ascending: false, nullsFirst: false }).order("id", { ascending: false }).range(from, to));
  } catch { throw new HttpError(500, "internal", "Could not search your threads."); }
  const lowerQ = q.toLocaleLowerCase("en-US"), results: ThreadSearchResult[] = [];
  // Rank per thread in small batches so one chatty thread cannot crowd out matches in other chats.
  for (let i = 0; i < threads.length && results.length < SEARCH_THREAD_LIMIT; i += SEARCH_PARALLEL) {
    const batch = threads.slice(i, i + SEARCH_PARALLEL);
    const matches = await Promise.all(batch.map(async (t): Promise<ThreadSearchMatch[]> => {
      const { data, error } = await client.from("coach_messages").select("id, thread_id, role, content, created_at")
        .eq("user_id", userId).eq("thread_id", t.id).textSearch("content", q, { type: "websearch", config: "english" })
        .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(SEARCH_MATCHES_PER_THREAD);
      if (error) throw new HttpError(503, "history_unavailable", "Could not search saved messages. Try again.");
      return ((data ?? []) as { id: string; role: string; content: string; created_at: string }[])
        .map((r) => ({ messageId: r.id, snippet: searchSnippet(wordsOf(r), q), at: r.created_at }));
    }));
    batch.forEach((t, idx) => {
      if ((t.title ?? "").toLocaleLowerCase("en-US").includes(lowerQ) || matches[idx].length > 0) {
        results.push({ threadId: t.id, title: t.title, matches: matches[idx] });
      }
    });
  }
  return results.slice(0, SEARCH_THREAD_LIMIT);
}
/** Saves one turn atomically via service-role `coach_save_turn` RPC with caller-verified `user_id`.
 *  With `facts`, the same transaction stores them and writes on the last row's `tool_calls.memory` what became of each. */
export async function persist(
  _client: SupabaseClient, threadId: string, rows: MessageRow[], newThreadTitle: string | null,
  summary: string | null | undefined, kind: "chat" | "plan", admin: SupabaseClient, facts: readonly MemoryOp[] = [],
): Promise<MessageRow[]> {
  const unanchored = rows.some((row, at) => row.role !== "user"
    && !rows.slice(0, at).some((u) => u.role === "user" && u.thread_id === row.thread_id && u.user_id === row.user_id));
  if (unanchored) throw new HttpError(500, "internal", "Could not save the turn.");
  const turn = {
    p_user_id: rows[0].user_id, p_thread_id: threadId, p_kind: kind,
    p_new_title: newThreadTitle === null ? null : newThreadTitle.slice(0, 80),
    p_rows: rows, p_summary: summary ?? null,
  };
  const { data, error } = facts.length ? await admin.rpc("coach_save_turn_memory", { ...turn, p_ops: facts }) : await admin.rpc("coach_save_turn", turn);
  if (error) throw saveError(error, newThreadTitle !== null);
  const { rows: saved, memory } = (facts.length ? data ?? {} : { rows: data }) as { rows?: unknown; memory?: unknown };
  const seqs = new Map(((saved ?? []) as { id: string; seq: number }[]).map((s) => [s.id, s.seq]));
  if (rows.some((r) => typeof seqs.get(r.id) !== "number")) throw new HttpError(500, "internal", "Could not save the turn.");
  return rows.map((r, i) => ({ ...r, seq: seqs.get(r.id) as number,
    ...(Array.isArray(memory) && i === rows.length - 1 ? { tool_calls: { ...(r.tool_calls as object), memory } } : {}) }));
}
function saveError(error: { message?: string }, newThread: boolean): HttpError {
  const msg = error.message ?? "";
  if (msg.includes("coach_chat_limit")) return new HttpError(409, "chat_limit", "You have eight chats. Continue an existing chat.");
  if (msg.includes("coach_message_exists") || msg.includes("coach_seq_busy")) return new HttpError(503, "in_progress", IN_PROGRESS);
  if (msg.includes("coach_thread_deleted")) return new HttpError(404, "not_found", "No such thread.");
  return new HttpError(500, "internal", newThread && msg.includes("coach_thread_exists") ? "Could not start a thread." : "Could not save the turn.");
}
