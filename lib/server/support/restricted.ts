import "server-only";
// The wall between support messages and the operations API. This is the only place that turns cases into something for
// that API. It reads the named columns of `support_cases` and never `feedback`, so no words, account or screen can pass.
// The words are for the named reviewers only (./inbox).
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";
import type { CaseCategory, CasePriority } from "@/lib/server/support/classify";

export type CaseStatus = "open" | "waiting" | "resolved" | "escalated";
/** The categories a template may answer. The others always go to a person. */
export type AnswerableCategory = Exclude<CaseCategory, "restricted" | "unknown">;
export type CaseTemplates = Readonly<Partial<Record<AnswerableCategory, readonly string[]>>>;
export type CaseSummary = {
  ref: string; revision: number; category: CaseCategory; status: CaseStatus; priority: CasePriority; allowedTemplates: string[];
};
export type CasePage = { version: 1; items: CaseSummary[]; cursor: string | null; observedAt: string };

export const CASE_PAGE_MAX = 100;
/** A case shows up this long after its last change, so that one saved a moment earlier but committed later is not skipped. */
const SETTLE_MS = 10_000;
const COLUMNS = "id, revision, category, status, priority, updated_at";
const CURSOR = /^([0-9]{13})\.([0-9a-f]{32})$/;
const REF = /^case_([0-9a-f]{32})$/;

type CaseRow = { id: string; revision: number; category: CaseCategory; status: CaseStatus; priority: CasePriority; updated_at: string };

const hexOf = (id: string): string => id.replaceAll("-", "");
const uuidOf = (hex: string): string => hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");

export const caseRefOf = (id: string): string => `case_${hexOf(id)}`;
/** The `support_cases.id` behind a public reference, or null when it is not one. */
export function caseIdOf(ref: string): string | null {
  const hex = REF.exec(ref)?.[1];
  return hex ? uuidOf(hex) : null;
}

/** The templates that may answer a case as it is now: none unless it is open, not urgent and in a category that templates may answer. */
export function templatesFor(row: { category: CaseCategory; status: CaseStatus; priority: CasePriority }, templates: CaseTemplates): string[] {
  if (row.status !== "open" || row.priority !== "normal" || row.category === "restricted" || row.category === "unknown") return [];
  return [...(templates[row.category] ?? [])];
}

/** Field by field on purpose: a column added to the table later does not leave by itself. */
const summaryOf = (row: CaseRow, templates: CaseTemplates): CaseSummary => ({
  ref: caseRefOf(row.id), revision: row.revision, category: row.category, status: row.status, priority: row.priority,
  allowedTemplates: templatesFor(row, templates),
});

/**
 * One page of cases, oldest change first. `cursor` is the one of the page before, null for the first page; a page without
 * cases gives the same cursor back. `admin` is the service-role client: check the caller's key first.
 */
export async function listCases(admin: SupabaseClient, opts: {
  cursor: string | null; templates: CaseTemplates; now?: Date; limit?: number;
}): Promise<CasePage> {
  const now = opts.now ?? new Date();
  let query = admin.from("support_cases").select(COLUMNS)
    .lte("updated_at", new Date(now.getTime() - SETTLE_MS).toISOString())
    .order("updated_at").order("id").limit(Math.min(Math.max(opts.limit ?? CASE_PAGE_MAX, 1), CASE_PAGE_MAX));
  if (opts.cursor !== null) {
    const [, ms, hex] = CURSOR.exec(opts.cursor) ?? [];
    if (!ms || !hex) throw new HttpError(400, "bad_request", "The cursor is not valid.");
    const at = new Date(Number(ms)).toISOString();
    query = query.or(`updated_at.gt.${at},and(updated_at.eq.${at},id.gt.${uuidOf(hex)})`);
  }
  const { data, error } = await query;
  // The code only: a database message can quote a row.
  if (error) throw new HttpError(503, "cases_unavailable", "Cases could not be read. Try again.", { cause: { code: error.code || "unknown" } });
  const rows = data as CaseRow[];
  const last = rows.at(-1);
  return {
    version: 1,
    items: rows.map((row) => summaryOf(row, opts.templates)),
    cursor: last ? `${String(Date.parse(last.updated_at)).padStart(13, "0")}.${hexOf(last.id)}` : opts.cursor,
    observedAt: now.toISOString(),
  };
}
