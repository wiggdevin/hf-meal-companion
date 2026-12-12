/**
 * The reads behind GET /api/shopping/recalls (Phase 20 2a, S9, spec D8). Session client only: the
 * catalog tables and `food_recalls` are readable by a signed-in user, so this holds no service role.
 *
 * Any read that errors, or answers fewer rows than its own count, throws a 503. An under-read is
 * the dangerous kind: a food with two GTINs read as one would match a code that is not the product's
 * (spec D8), so a partial answer is never used. A key a read did not find is "no match", not an error.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";
import {
  buildAlerts, identityKeys, singleGtinFoods, windowEndDate, windowStartDate, type CatalogLookup, type RecallReportAlert,
  type RecallRowInput, type StoredRecall,
} from "@/lib/shopping/recall-alerts";

const CHUNK = 50;
const unavailable = (cause?: unknown) =>
  new HttpError(503, "recalls_unavailable", "Recall reports could not be read.", { cause });

function chunks<T>(items: T[], size = CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

type Page<T> = { data: T[] | null; error: unknown; count: number | null };

/** All rows of one chunked read; throws unless every chunk answered all the rows its count named. */
async function readAll<T>(parts: unknown[][], read: (part: never) => PromiseLike<Page<T>>): Promise<T[]> {
  const rows: T[] = [];
  for (const part of parts) {
    const res = await read(part as never);
    if (res.error || !res.data || res.count === null || res.count !== res.data.length) throw unavailable(res.error);
    rows.push(...res.data);
  }
  return rows;
}

export async function readRecallAlerts(client: SupabaseClient, rows: RecallRowInput[],
  now = new Date()): Promise<RecallReportAlert[]> {
  const { refIds, revisionIds } = identityKeys(rows);
  const [refRows, revRows] = await Promise.all([
    readAll<{ id: string; kind: "catalog" | "user"; catalog_food_id: number | null }>(chunks(refIds),
      (ids) => client.from("food_refs").select("id, kind, catalog_food_id", { count: "exact" }).in("id", ids)),
    readAll<{ id: number; catalog_food_id: number }>(chunks(revisionIds),
      (ids) => client.from("catalog_food_revisions").select("id, catalog_food_id", { count: "exact" }).in("id", ids)),
  ]);
  const lookup: CatalogLookup = {
    refs: new Map(refRows.map((r) => [r.id, { kind: r.kind, catalogFoodId: r.catalog_food_id }])),
    revisions: new Map(revRows.map((r) => [Number(r.id), Number(r.catalog_food_id)])),
  };
  const foodIds = [...new Set([...lookup.revisions.values(),
    ...[...lookup.refs.values()].flatMap((r) => (r.catalogFoodId === null ? [] : [Number(r.catalogFoodId)]))])];
  if (foodIds.length === 0) return [];

  const barcodes = await readAll<{ gtin14: string; catalog_food_id: number }>(chunks(foodIds),
    (ids) => client.from("catalog_barcodes").select("gtin14, catalog_food_id", { count: "exact" })
      .in("catalog_food_id", ids));
  const gtinByFood = singleGtinFoods(barcodes.map((b) => ({ gtin14: String(b.gtin14), catalog_food_id: Number(b.catalog_food_id) })));
  const gtins = [...new Set(gtinByFood.values())];
  if (gtins.length === 0) return [];

  const recalls = await readAll<StoredRecall>(chunks(gtins),
    (codes) => client.from("food_recalls")
      .select("recall_number, gtin14, reason, classification, status, code_info, report_date", { count: "exact" })
      .overlaps("gtin14", codes).gte("report_date", windowStartDate(now)).lte("report_date", windowEndDate(now)));
  return buildAlerts(rows, lookup, gtinByFood, recalls, now);
}

const PAGE = 500;

/**
 * Every live pantry row's id and identity, read in counted pages: a short or failed page throws 503
 * rather than leaving a row out silently (the default 1,000-row API cap would).
 */
export async function readPantryRows(client: SupabaseClient, userId: string): Promise<RecallRowInput[]> {
  const rows: RecallRowInput[] = [];
  for (let from = 0; ; from += PAGE) {
    const res = await client.from("shopping_pantry").select("id, identity", { count: "exact" })
      .eq("user_id", userId).is("deleted_at", null).order("id").range(from, from + PAGE - 1);
    if (res.error || !res.data || res.count === null) throw unavailable(res.error);
    rows.push(...(res.data as { id: string; identity: RecallRowInput["identity"] }[])
      .map((row) => ({ kind: "pantry" as const, id: row.id, identity: row.identity })));
    if (res.data.length === 0 || from + res.data.length >= res.count) {
      if (rows.length !== res.count) throw unavailable();
      return rows;
    }
  }
}
