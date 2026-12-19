// Session-client reads for GET /api/shopping/recalls. Throws 503 on error or under-read (count mismatch).
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";
import { chunk } from "@/lib/server/paged-read";
import {
  buildAlerts, identityKeys, singleGtinFoods, windowEndDate, windowStartDate,
  type CatalogLookup, type RecallReportAlert, type RecallRowInput, type StoredRecall,
} from "@/lib/shopping/recall-alerts";

const CHUNK = 50;
const PAGE = 500;
const unavailable = (cause?: unknown) =>
  new HttpError(503, "recalls_unavailable", "Recall reports could not be read.", { cause });

type Page<T> = { data: T[] | null; error: unknown; count: number | null };

async function readAll<T>(parts: unknown[][], read: (part: never) => PromiseLike<Page<T>>): Promise<T[]> {
  const rows: T[] = [];
  for (const part of parts) {
    const res = await read(part as never);
    if (res.error || !res.data || res.count === null || res.count !== res.data.length) throw unavailable(res.error);
    rows.push(...res.data);
  }
  return rows;
}

const readIn = <T>(client: SupabaseClient, table: string, cols: string, col: string, ids: (string | number)[]) =>
  readAll<T>(chunk(ids, CHUNK), (part) => client.from(table).select(cols, { count: "exact" }).in(col, part) as unknown as PromiseLike<Page<T>>);

export async function readRecallAlerts(client: SupabaseClient, rows: RecallRowInput[], now = new Date()): Promise<RecallReportAlert[]> {
  const { refIds, revisionIds } = identityKeys(rows);
  const [refRows, revRows] = await Promise.all([
    readIn<{ id: string; kind: "catalog" | "user"; catalog_food_id: number | null }>(client, "food_refs", "id, kind, catalog_food_id", "id", refIds),
    readIn<{ id: number; catalog_food_id: number }>(client, "catalog_food_revisions", "id, catalog_food_id", "id", revisionIds),
  ]);
  const lookup: CatalogLookup = {
    refs: new Map(refRows.map((r) => [r.id, { kind: r.kind, catalogFoodId: r.catalog_food_id }])),
    revisions: new Map(revRows.map((r) => [Number(r.id), Number(r.catalog_food_id)])),
  };
  const foodIds = [...new Set([...lookup.revisions.values(),
    ...[...lookup.refs.values()].flatMap((r) => (r.catalogFoodId === null ? [] : [Number(r.catalogFoodId)]))])];
  if (foodIds.length === 0) return [];
  const barcodes = await readIn<{ gtin14: string; catalog_food_id: number }>(client, "catalog_barcodes", "gtin14, catalog_food_id", "catalog_food_id", foodIds);
  const gtinByFood = singleGtinFoods(barcodes.map((b) => ({ gtin14: String(b.gtin14), catalog_food_id: Number(b.catalog_food_id) })));
  const gtins = [...new Set(gtinByFood.values())];
  if (gtins.length === 0) return [];
  const recalls = await readAll<StoredRecall>(chunk(gtins, CHUNK), (codes) => client.from("food_recalls")
    .select("recall_number, gtin14, reason, classification, status, code_info, report_date", { count: "exact" })
    .overlaps("gtin14", codes).gte("report_date", windowStartDate(now)).lte("report_date", windowEndDate(now)));
  return buildAlerts(rows, lookup, gtinByFood, recalls, now);
}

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
