// Session-client reads for GET /api/shopping/recalls. Throws 503 on error or under-read (count mismatch).
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays } from "@/lib/recipes-hub/put-in-meal";
import { HttpError } from "@/lib/server/auth";
import { chunk, fetchAllRows } from "@/lib/server/paged-read";
import { errMsg } from "@/lib/server/log-shared";
import { cancellableWait, fetchActiveRevisions } from "@/lib/server/query-helpers";
import { PANTRY_BOX_DAYS } from "@/lib/shopping/focus";
import { eatenSlotsSchema } from "@/lib/sync/plan-days-schema";
import { buildAlerts, identityKeys, scannedAlerts, singleGtinFoods, windowEndDate, windowStartDate, type CatalogLookup, type OwnFood, type OwnFoodReport,
  type RecallReportAlert, type RecallRowInput, type StoredRecall } from "@/lib/shopping/recall-alerts";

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
  return buildAlerts(rows, lookup, gtinByFood, await readReports(client, gtins, now), now);
}
const readReports = (client: SupabaseClient, gtins: string[], now: Date) => readAll<StoredRecall>(chunk(gtins, CHUNK), (codes) => client.from("food_recalls")
  .select("recall_number, gtin14, reason, classification, status, code_info, report_date", { count: "exact" })
  .overlaps("gtin14", codes).gte("report_date", windowStartDate(now)).lte("report_date", windowEndDate(now)));

const SCAN_MS = 1_000;
/** The reports on a barcode that is being scanned. A scan never waits long for them, and never fails for them: then it says nothing about reports. */
export async function readScannedReports(client: SupabaseClient, gtin14: string, now = new Date()): Promise<RecallReportAlert[]> {
  const timer = cancellableWait(SCAN_MS);
  try { return scannedAlerts(gtin14, await Promise.race([readReports(client, [gtin14], now), timer.done.then(() => { throw new Error("it took too long"); })])); }
  catch (error) { console.error("barcode: recall reports could not be read", { error: errMsg(error) }); return []; } finally { timer.cancel(); }
}

const everyRow = async <T>(page: () => unknown): Promise<T[]> => {
  type Ranged = { range: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }> };
  try { return await fetchAllRows<T>((from, to) => (page() as Ranged).range(from, to)); } catch (cause) { throw unavailable(cause); }
};
/** What a list says is at home: the kitchen shows a ticked line under the line's own id. */
export async function readBoughtRows(client: SupabaseClient, userId: string, now = new Date()): Promise<RecallRowInput[]> {
  const since = `${addDays(windowEndDate(now), -PANTRY_BOX_DAYS - 1)}T00:00:00Z`;
  const rows = await everyRow<{ id: string; identity: RecallRowInput["identity"] }>(() => client.from("shopping_lines").select("id, identity")
    .eq("user_id", userId).eq("checked", true).gte("updated_at", since).order("id"));
  return rows.map(({ id, identity }) => ({ kind: "pantry", id, identity }));
}

/** How far back a meal counts. The food is eaten, but the rest of its pack can be in the freezer. */
export const ATE_DAYS = 90;
/** The products this account ate or saved. Not the foods it marked as Favored: such a mark goes on every product of that name, also on ones the person never had. */
async function readOwnFoods(client: SupabaseClient, userId: string, now: Date): Promise<OwnFood[]> {
  const mine = (table: string, columns: string) => client.from(table).select(columns).eq("user_id", userId), own = (table: string, columns: string) => mine(table, columns).is("deleted_at", null);
  const since = addDays(windowEndDate(now), -ATE_DAYS);
  const [entries, days, planned, starred, meals] = await Promise.all([
    everyRow<{ local_date: string; log_items: { food_ref_id: string }[] }>(() => own("log_entries", "id, local_date, log_items(food_ref_id)").gte("local_date", since).order("id")),
    everyRow<{ local_date: string; eaten_slots: unknown }>(() => mine("plan_days", "local_date, eaten_slots").gte("local_date", since).order("local_date")),
    everyRow<{ local_date: string; slot_id: string; recipe_revision_id: string; ingredient_snapshot: unknown }>(() => mine("recipe_plan_selections", "id, local_date, slot_id, recipe_revision_id, ingredient_snapshot")
      .gte("local_date", since).order("id")),
    everyRow<{ food_ref_id: string }>(() => own("favorites_foods", "food_ref_id").order("food_ref_id")),
    everyRow<{ favorites_meal_items: { food_ref_id: string }[] }>(() => own("favorites_meals", "id, favorites_meal_items(food_ref_id)").order("id")),
  ]);
  const foods = new Map<string, string | null>([...starred, ...meals.flatMap((m) => m.favorites_meal_items)].map((r) => [r.food_ref_id, null]));
  const ate = (id: string, on: string) => { if (on > (foods.get(id) ?? "")) foods.set(id, on); };
  for (const { local_date, log_items } of entries) for (const { food_ref_id } of log_items) ate(food_ref_id, local_date);
  // A planned recipe that was ticked off is not in the log. Its ingredients are the ones it was planned with.
  const eaten = new Set(days.flatMap(({ local_date, eaten_slots }) => Object.entries(eatenSlotsSchema.safeParse(eaten_slots).data ?? {})
    .flatMap(([slot, mark]) => (mark?.eaten_at && mark.consumed ? [`${local_date}:${slot}:${mark.consumed.baseMealId}`] : []))));
  for (const { local_date, slot_id, recipe_revision_id, ingredient_snapshot } of planned) {
    if (!eaten.has(`${local_date}:${slot_id}:recipe:${recipe_revision_id}`) || !Array.isArray(ingredient_snapshot)) continue;
    for (const line of ingredient_snapshot as { foodRefId?: unknown }[]) if (typeof line?.foodRefId === "string") ate(line.foodRefId, local_date);
  }
  return [...foods].map(([id, ateOn]) => ({ id, ateOn }));
}
/** The food databases do not have the product any more. Its report still says what it is about. */
const NO_NAME = "A product without a name";
/** The FDA reports on products that this account ate or saved, the newest report first. */
export async function readOwnFoodReports(client: SupabaseClient, userId: string, now = new Date()): Promise<OwnFoodReport[]> {
  const foods = await readOwnFoods(client, userId, now);
  const alerts = await readRecallAlerts(client, foods.map(({ id }) => ({ kind: "food", id,
    identity: { foodRefId: id, foodDbId: null, catalogFoodRevisionId: null, purchaseState: "as_purchased", variantKey: "as_purchased" } })), now);
  if (!alerts.length) return [];
  const refs = await readIn<{ id: string; catalog_food_id: number }>(client, "food_refs", "id, catalog_food_id", "id", [...new Set(alerts.map((a) => a.id))]);
  const products = await fetchActiveRevisions<{ catalog_food_id: number; description: string; brand: string | null }>(client, refs.map((r) => Number(r.catalog_food_id)), "catalog_food_id, description, brand")
    .catch((cause: unknown) => { throw unavailable(cause); });
  const named = new Map(products.map((p) => [Number(p.catalog_food_id), [p.brand, p.description].filter(Boolean).join(" · ")])), foodOf = new Map(refs.map((r) => [r.id, Number(r.catalog_food_id)]));
  const newest = (food: OwnFoodReport) => food.alerts[0].reportDate ?? "";
  return foods.flatMap((food): OwnFoodReport[] => {
    const its = alerts.filter((a) => a.id === food.id);
    return its.length ? [{ ...food, name: named.get(foodOf.get(food.id) ?? NaN) || NO_NAME, alerts: its }] : [];
  }).sort((a, b) => newest(b).localeCompare(newest(a)) || a.name.localeCompare(b.name, "en"));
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
