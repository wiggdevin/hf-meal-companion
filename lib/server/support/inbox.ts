import "server-only";
/** The messages from Settings, for the people who look after them (SUPPORT_REVIEWER_USER_IDS). The words leave the server
 *  only after support_message_log says who gets them, and never with the account or the address behind them. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";
import { fetchAllRows } from "@/lib/server/paged-read";
import { classify, type CaseCategory, type CasePriority } from "@/lib/server/support/classify";
import { caseRefOf } from "@/lib/server/support/restricted";
import type { SupportList, SupportMessage } from "@/lib/support/types";

type Case = { id: string; category: CaseCategory; priority: CasePriority };
type Row = { id: string; message: string; screen: string | null; created_at: string; closed_at: string | null; closed_by: string | null;
  support_cases: Case | Case[] | null };
type Answer = { data: unknown; error: { code?: string } | null; count?: number | null };

export const SUPPORT_PAGE = 30, SUPPORT_MOST = 300;
const COLUMNS = "id,message,screen,created_at,closed_at,closed_by,support_cases(id,category,priority)";

/** Named accounts only. There is no "everyone" value, and nobody is a reviewer by default. */
export const isSupportReviewer = (userId: string, env: { SUPPORT_REVIEWER_USER_IDS?: string; NODE_ENV?: string } = process.env): boolean =>
  userId !== "" && (env.SUPPORT_REVIEWER_USER_IDS ?? "").split(",").some((id) => id.trim().toLowerCase() === userId.toLowerCase());
export function assertSupportReviewer(userId: string): void {
  if (!isSupportReviewer(userId)) throw new HttpError(404, "not_found", "There is nothing here.");
}
/** The code only: a database message can quote a row. */
const unavailable = (code = "unknown") =>
  new HttpError(503, "support_unavailable", "The messages could not be reached. Try again.", { cause: { code } });
async function rowsOf(query: PromiseLike<Answer>): Promise<{ data: Row[]; count: number; error: null }> {
  const { data, error, count } = await query;
  if (error || !Array.isArray(data)) throw unavailable(error?.code);
  return { data: data as Row[], count: count ?? data.length, error: null };
}

function messageOf(row: Row, reviewerId: string): SupportMessage {
  const found = [row.support_cases].flat()[0], sorted = classify(row.message);
  return {
    id: row.id, text: row.message, at: row.created_at, screen: row.screen, caseRef: found ? caseRefOf(found.id) : null,
    // Without membership there is no case, and a case is "unknown" as soon as no template fits. The words can still say more.
    kind: found && found.category !== "unknown" ? found.category : sorted.category,
    urgent: found?.priority === "urgent" || sorted.priority === "urgent",
    closed: row.closed_at === null ? null
      : { at: row.closed_at, by: row.closed_by === null ? "email" : row.closed_by === reviewerId ? "you" : "reviewer" },
  };
}

/** Open: the urgent ones first, then the newest. What is urgent is worked out from the words, so all open ones are sorted here. */
async function readOpen(admin: SupabaseClient, reviewerId: string, size: number): Promise<SupportList> {
  const rows = await fetchAllRows<Row>((from, to) => rowsOf(admin.from("feedback").select(COLUMNS).is("closed_at", null)
    .order("created_at", { ascending: false }).order("id").range(from, to)));
  const all = rows.map((row) => messageOf(row, reviewerId)).sort((a, b) => Number(b.urgent) - Number(a.urgent));
  return { items: all.slice(0, size), total: all.length };
}
/** Closed: the last one first. */
async function readClosed(admin: SupabaseClient, reviewerId: string, size: number): Promise<SupportList> {
  const { data, count } = await rowsOf(admin.from("feedback").select(COLUMNS, { count: "exact" }).not("closed_at", "is", null)
    .order("closed_at", { ascending: false }).order("id").range(0, size - 1));
  return { items: data.map((row) => messageOf(row, reviewerId)), total: count };
}
export async function listMessages(admin: SupabaseClient, reviewerId: string, closed: boolean, take = SUPPORT_PAGE): Promise<SupportList> {
  const list = await (closed ? readClosed : readOpen)(admin, reviewerId, Math.min(Math.max(take, SUPPORT_PAGE), SUPPORT_MOST));
  if (list.items.length) {
    const { error } = await admin.from("support_message_log")
      .insert(list.items.map(({ id }) => ({ feedback_id: id, actor: reviewerId, action: "read" })));
    if (error) throw unavailable(error.code);
  }
  return list;
}
/** For the line in the reviewer's Settings. Reads no words. Null when it cannot be read, so a failure never looks like "nothing waits". */
export async function countOpenMessages(admin: SupabaseClient): Promise<number | null> {
  const { count, error } = await admin.from("feedback").select("id", { count: "exact", head: true }).is("closed_at", null);
  return error ? null : count;
}
export async function closeMessage(admin: SupabaseClient, reviewerId: string, id: string, closed: boolean): Promise<void> {
  const { data, error } = await admin.rpc("support_close_message", { p_reviewer: reviewerId, p_message: id, p_closed: closed });
  if (error) throw unavailable(error.code);
  if (data !== true) throw new HttpError(404, "message_gone", "This message is no longer there. Its account may be deleted.");
}
