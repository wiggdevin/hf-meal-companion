/**
 * S9 recall data (Phase 20 2a, spec D7): the daily read of openFDA's food enforcement reports into
 * `food_recalls` (migration 20270112090100). Service-role only: the one caller is
 * `app/api/cron/food-recalls`.
 *
 * Every page is fetched before anything is written, so a failed or cut-off fetch changes nothing.
 * Reports come oldest first, so a run that stops at the 5,000-record cap leaves no gap: the next
 * run starts 60 days before the newest stored report and carries on. The window reaches back 60
 * days because FDA corrects and reclassifies reports after they are filed; a re-read report
 * replaces its row. A report that names no readable code is stored with an empty array.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { indexRecall, type RecallRecord } from "@/lib/shopping/recall-match";

export const OPENFDA_ENFORCEMENT_URL = "https://api.fda.gov/food/enforcement.json";
export const FIRST_RUN_DAYS = 365;
export const OVERLAP_DAYS = 60;
export const MAX_RECORDS = 5_000;
const PAGE = 1_000;
const TEXT_MAX = 20_000;
const DAY_MS = 86_400_000;

/** The part of an openFDA record this job reads (all text), before it is checked. */
type Raw = RecallRecord & { status?: string };

export type FoodRecallRow = {
  recall_number: string; gtin14: string[]; product_description: string | null; code_info: string | null;
  reason: string | null; classification: string | null; status: string | null;
  recalling_firm: string | null; report_date: string | null; fetched_at: string;
};

const ymd = (date: Date) => date.toISOString().slice(0, 10).replaceAll("-", "");
const cap = (value: unknown, max: number): string | null => {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text) return null;
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};

/** `YYYYMMDD` as an ISO date, or null for anything that is not a real calendar day. */
export function reportDate(value: unknown): string | null {
  if (typeof value !== "string" || !/^\d{8}$/.test(value)) return null;
  const iso = `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6)}`;
  const parsed = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== iso ? null : iso;
}

/** One stored row from an openFDA record, or null when it has no usable recall number. */
export function toRow(record: unknown, fetchedAt: string): FoodRecallRow | null {
  if (!record || typeof record !== "object") return null;
  const raw = record as Raw;
  const recallNumber = cap(raw.recall_number, 64);
  if (!recallNumber) return null;
  const indexed = indexRecall({ ...raw, recall_number: recallNumber,
    product_description: typeof raw.product_description === "string" ? raw.product_description : undefined,
    code_info: typeof raw.code_info === "string" ? raw.code_info : undefined });
  return {
    recall_number: recallNumber, gtin14: indexed.gtin14,
    product_description: cap(raw.product_description, TEXT_MAX), code_info: cap(raw.code_info, TEXT_MAX),
    reason: cap(raw.reason_for_recall, TEXT_MAX), classification: cap(raw.classification, 64),
    status: cap(raw.status, 64), recalling_firm: cap(raw.recalling_firm, 400),
    report_date: reportDate(raw.report_date), fetched_at: fetchedAt,
  };
}

/** The first report date to ask FDA for: 60 days before the newest stored one, else 365 days back. */
export function windowStart(newest: string | null, now: Date): Date {
  const base = newest ? Date.parse(`${newest}T00:00:00Z`) : Number.NaN;
  return Number.isNaN(base) ? new Date(now.getTime() - FIRST_RUN_DAYS * DAY_MS)
    : new Date(base - OVERLAP_DAYS * DAY_MS);
}

async function fetchPage(url: string, fetchImpl: typeof fetch): Promise<unknown[]> {
  const res = await fetchImpl(url, { headers: { accept: "application/json" }, cache: "no-store",
    signal: AbortSignal.timeout(25_000) });
  // openFDA answers 404 NOT_FOUND for a search with no match: nothing new, not a failure.
  if (res.status === 404) return [];
  if (!res.ok) throw new Error(`openFDA answered HTTP ${res.status}`);
  const body = (await res.json()) as { results?: unknown };
  if (!Array.isArray(body?.results)) throw new Error("openFDA answered without a results list");
  return body.results;
}

export type RefreshResult = { since: string; fetched: number; written: number; skipped: number };

/** Fetches new and corrected reports and upserts them. Throws, having written nothing, when a read fails. */
export async function refreshFoodRecalls(admin: SupabaseClient,
  opts: { now?: Date; fetchImpl?: typeof fetch } = {}): Promise<RefreshResult> {
  const now = opts.now ?? new Date();
  const fetchImpl = opts.fetchImpl ?? fetch;
  const latest = await admin.from("food_recalls").select("report_date")
    .not("report_date", "is", null).order("report_date", { ascending: false }).limit(1);
  if (latest.error) throw new Error("food_recalls could not be read", { cause: latest.error });
  const newest = (latest.data?.[0] as { report_date?: string } | undefined)?.report_date ?? null;
  const since = windowStart(newest, now);
  const search = `report_date:[${ymd(since)}+TO+${ymd(now)}]`;

  const fetchedAt = now.toISOString();
  const rows = new Map<string, FoodRecallRow>();
  let fetched = 0;
  let skipped = 0;
  for (let skip = 0; fetched < MAX_RECORDS; skip += PAGE) {
    const limit = Math.min(PAGE, MAX_RECORDS - fetched);
    const results = await fetchPage(
      `${OPENFDA_ENFORCEMENT_URL}?search=${search}&sort=report_date:asc&limit=${limit}&skip=${skip}`, fetchImpl);
    for (const record of results) {
      const row = toRow(record, fetchedAt);
      if (row) rows.set(row.recall_number, row); else skipped += 1;
    }
    fetched += results.length;
    if (results.length < limit) break;
  }

  const all = [...rows.values()];
  for (let i = 0; i < all.length; i += 500) {
    const { error } = await admin.from("food_recalls").upsert(all.slice(i, i + 500), { onConflict: "recall_number" });
    if (error) throw new Error("food_recalls could not be written", { cause: error });
  }
  return { since: since.toISOString().slice(0, 10), fetched, written: all.length, skipped };
}
