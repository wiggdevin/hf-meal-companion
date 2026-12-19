import type { SupabaseClient } from "@supabase/supabase-js";
import { isCalendarDate } from "@/lib/server/validate";
import { indexRecall, type RecallRecord } from "@/lib/shopping/recall-match";

export const OPENFDA_ENFORCEMENT_URL = "https://api.fda.gov/food/enforcement.json";
export const FIRST_RUN_DAYS = 365;
export const OVERLAP_DAYS = 60;
export const MAX_RECORDS = 5_000;
const PAGE = 1_000; const TEXT_MAX = 20_000; const DAY_MS = 86_400_000;
export type FoodRecallRow = {
  recall_number: string; gtin14: string[]; product_description: string | null; code_info: string | null;
  reason: string | null; classification: string | null; status: string | null;
  recalling_firm: string | null; report_date: string | null; fetched_at: string;
};
export type RefreshResult = { since: string; fetched: number; written: number; skipped: number };
const ymd = (date: Date) => date.toISOString().slice(0, 10).replaceAll("-", "");
const cap = (v: unknown, max: number): string | null => {
  if (typeof v !== "string") return null; const t = v.trim();
  return !t ? null : t.length > max ? `${t.slice(0, max - 1)}…` : t;
};
export const reportDate = (v: unknown): string | null => {
  if (typeof v !== "string" || !/^\d{8}$/.test(v)) return null;
  const iso = `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6)}`;
  return isCalendarDate(iso) ? iso : null;
};
export function toRow(record: unknown, fetchedAt: string): FoodRecallRow | null {
  if (!record || typeof record !== "object") return null;
  const raw = record as RecallRecord & { status?: string };
  const recallNumber = cap(raw.recall_number, 64);
  if (!recallNumber) return null;
  const indexed = indexRecall({ ...raw, recall_number: recallNumber,
    product_description: typeof raw.product_description === "string" ? raw.product_description : undefined,
    code_info: typeof raw.code_info === "string" ? raw.code_info : undefined });
  return { recall_number: recallNumber, gtin14: indexed.gtin14, product_description: cap(raw.product_description, TEXT_MAX),
    code_info: cap(raw.code_info, Infinity), reason: cap(raw.reason_for_recall, TEXT_MAX), classification: cap(raw.classification, 64),
    status: cap(raw.status, 64), recalling_firm: cap(raw.recalling_firm, 400), report_date: reportDate(raw.report_date), fetched_at: fetchedAt };
}
export const windowStart = (newest: string | null, now: Date): Date => {
  const base = newest ? Date.parse(`${newest}T00:00:00Z`) : Number.NaN;
  return new Date(Number.isNaN(base) ? now.getTime() - FIRST_RUN_DAYS * DAY_MS : base - OVERLAP_DAYS * DAY_MS);
};
async function fetchPage(url: string, fetchImpl: typeof fetch, first: boolean) {
  const res = await fetchImpl(url, { headers: { accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(25_000) });
  if (res.status === 404 && first) {
    const body = await res.json().catch(() => null);
    if (typeof body === "object" && body !== null && (body as { error?: { code?: unknown } }).error?.code === "NOT_FOUND") return { results: [] as unknown[], total: 0 };
    throw new Error("openFDA answered HTTP 404 without its no-match body");
  }
  if (!res.ok) throw new Error(`openFDA answered HTTP ${res.status}`);
  const body = (await res.json()) as { results?: unknown; meta?: { results?: { total?: unknown } } };
  const total = body?.meta?.results?.total;
  if (!Array.isArray(body?.results)) throw new Error("openFDA answered without a results list");
  if (typeof total !== "number" || !Number.isInteger(total) || total < 0) throw new Error("openFDA answered without a result total");
  return { results: body.results, total };
}
export async function refreshFoodRecalls(admin: SupabaseClient, opts: { now?: Date; fetchImpl?: typeof fetch } = {}): Promise<RefreshResult> {
  const now = opts.now ?? new Date(); const fetchImpl = opts.fetchImpl ?? fetch;
  const latest = await admin.from("food_recalls").select("report_date").not("report_date", "is", null).order("report_date", { ascending: false }).limit(1);
  if (latest.error) throw new Error("food_recalls could not be read", { cause: latest.error });
  const newest = (latest.data?.[0] as { report_date?: string } | undefined)?.report_date ?? null;
  const firstRun = newest === null; const since = windowStart(newest, now);
  const search = `report_date:[${ymd(since)}+TO+${ymd(now)}]`; const fetchedAt = now.toISOString();
  const rows = new Map<string, FoodRecallRow>();
  let fetched = 0; let skipped = 0; let expected: number | null = null;
  for (let skip = 0; expected === null || skip < expected; skip += PAGE) {
    const limit = expected === null ? PAGE : Math.min(PAGE, expected - skip);
    const page = await fetchPage(`${OPENFDA_ENFORCEMENT_URL}?search=${search}&sort=report_date:asc&limit=${limit}&skip=${skip}`, fetchImpl, expected === null);
    const nextExpected = firstRun ? Math.min(page.total, MAX_RECORDS) : page.total;
    if (expected === null) expected = nextExpected;
    else if (nextExpected !== expected) throw new Error("openFDA's result total changed while it was being read");
    const want = Math.min(PAGE, expected - skip);
    if (page.results.length !== want) throw new Error(`openFDA answered ${page.results.length} of ${want} expected records at ${skip}`);
    for (const record of page.results) { const r = toRow(record, fetchedAt); if (r) rows.set(r.recall_number, r); else skipped += 1; }
    fetched += page.results.length;
    if (expected === 0) break;
  }
  const all = [...rows.values()];
  if (all.length > 0) {
    const { error } = await admin.rpc("upsert_food_recalls", { rows: all });
    if (error) throw new Error("food_recalls could not be written", { cause: error });
  }
  return { since: since.toISOString().slice(0, 10), fetched, written: all.length, skipped };
}
