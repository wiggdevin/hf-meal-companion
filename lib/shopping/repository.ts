import "server-only";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";
import { normalizeMealPeople, type MealPeople } from "./diners";
import { namesOtherFood } from "./name-key";
import { readAllPages, type PageOf } from "./period-read";
import { isPriceMode } from "./pricing";
import { unknownStore } from "./saved-store-check";
import type { PantryItem, PriceMode, ShoppingLine, ShoppingPeriod, ShoppingPurchaseWindow } from "./types";

type Db = Record<string, unknown>;
const num = (v: unknown) => v == null ? null : Number(v);
function err(status: number, code: string, msg: string, cause?: unknown): never {
  throw new HttpError(status, code, msg, cause === undefined ? undefined : { cause });
}
function issue(e: unknown): never { err(503, "shopping_unavailable", "Shopping is unavailable. Try again shortly.", e); }
function stale(): never { err(409, "stale_revision", "This list changed. Reload and retry your edit."); }
function keyConflict(): never { err(409, "idempotency_conflict", "This request ID was already used with different shopping details."); }
function duplicateStock(): never { err(409, "pantry_identity_exists", "This food is already in your pantry. Reload and edit its confirmed amount."); }
function absent(): never { err(404, "not_found", "Shopping item not found."); }

function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => a.localeCompare(b))
      .map(([k, x]) => `${JSON.stringify(k)}:${canonical(x)}`).join(",")}}`;
  }
  return JSON.stringify(v);
}
export const createFingerprint = (value: unknown) => createHash("sha256").update(canonical(value)).digest("hex");

function period(r: Db): ShoppingPeriod {
  const mp = normalizeMealPeople(r.meal_people);
  return {
    id: String(r.id), userId: String(r.user_id), startDate: String(r.start_date), endDate: String(r.end_date),
    timezone: String(r.timezone), people: Number(r.people), ...(mp ? { mealPeople: mp } : {}),
    mealCoverage: r.meal_coverage as string[], mode: r.mode as ShoppingPeriod["mode"],
    priceMode: isPriceMode(r.price_mode) ? r.price_mode : "balanced", effort: r.effort as ShoppingPeriod["effort"],
    maxActiveMinutes: num(r.max_active_minutes), variety: r.variety as ShoppingPeriod["variety"],
    budgetAmount: num(r.budget_amount), currency: r.currency as string | null, locale: r.locale as string | null,
    lockMode: r.lock_mode as ShoppingPeriod["lockMode"], title: typeof r.title === "string" ? r.title : null,
    ...(typeof r.updated_at === "string" ? { updatedAt: r.updated_at } : {}),
    planRevision: Number(r.plan_revision), revision: Number(r.rev),
  };
}
const line = (r: Db): ShoppingLine => ({
  id: String(r.id), periodId: String(r.period_id), origin: r.origin as ShoppingLine["origin"], name: String(r.name),
  identity: r.identity as ShoppingLine["identity"], category: r.category as ShoppingLine["category"],
  needGrams: num(r.need_grams), confirmedStockGrams: num(r.confirmed_stock_grams), buyGrams: num(r.buy_grams),
  packageGrams: num(r.package_grams), purchaseConversionStatus: r.purchase_conversion_status as ShoppingLine["purchaseConversionStatus"],
  sources: r.sources as ShoppingLine["sources"], pinned: Boolean(r.pinned), checked: Boolean(r.checked),
  note: r.note as string | null, revision: Number(r.rev),
  ...(typeof r.store_place_id === "string" ? { storePlaceId: r.store_place_id } : {}),
});
const pantry = (r: Db): PantryItem => ({
  id: String(r.id), userId: String(r.user_id), name: String(r.name), identity: r.identity as PantryItem["identity"],
  confirmedGrams: num(r.confirmed_grams), confirmedAt: String(r.confirmed_at), revision: Number(r.rev),
  source: r.source === "photo" ? "photo" : "manual",
});
const purchaseWindow = (r: Db): ShoppingPurchaseWindow => ({
  id: String(r.id), periodId: String(r.period_id), lineId: String(r.line_id),
  windowStartDate: String(r.window_start_date), windowEndDate: String(r.window_end_date),
  needGrams: num(r.need_grams), confirmedStockGrams: num(r.confirmed_stock_grams), buyGrams: num(r.buy_grams),
  checked: Boolean(r.checked), note: r.note as string | null, revision: Number(r.rev),
});

export type PeriodDraft = Omit<ShoppingPeriod, "id" | "userId" | "planRevision" | "revision" | "title" | "updatedAt" | "mealPeople" | "priceMode">
  & { title?: string | null; mealPeople?: MealPeople | null; priceMode?: PriceMode };
export type LineDraft = Omit<ShoppingLine, "id" | "periodId" | "revision" | "ruleMark" | "pantryCheck">;
export type PantryDraft = Omit<PantryItem, "id" | "userId" | "confirmedAt" | "revision" | "ruleMark" | "source">;
export type PurchaseWindowPatch = Partial<Pick<ShoppingPurchaseWindow, "checked" | "note">>;
export type PeriodPatch = Partial<Pick<ShoppingPeriod, "startDate" | "endDate" | "timezone" | "people" | "mealCoverage" | "mode"
  | "priceMode" | "effort" | "maxActiveMinutes" | "variety" | "budgetAmount" | "currency" | "locale" | "lockMode" | "planRevision" | "title">>
  & { mealPeople?: MealPeople | null };
export type LinePatch = Partial<Pick<ShoppingLine, "name" | "identity" | "category" | "needGrams" | "confirmedStockGrams"
  | "buyGrams" | "packageGrams" | "purchaseConversionStatus" | "sources" | "pinned" | "checked" | "note" | "storePlaceId">>;

const PERIOD_COLS: Record<string, string> = {
  startDate: "start_date", endDate: "end_date", timezone: "timezone", people: "people", mealCoverage: "meal_coverage",
  mode: "mode", priceMode: "price_mode", effort: "effort", maxActiveMinutes: "max_active_minutes", variety: "variety",
  budgetAmount: "budget_amount", currency: "currency", locale: "locale", lockMode: "lock_mode", planRevision: "plan_revision", title: "title",
};
const LINE_COLS: Record<string, string> = {
  name: "name", identity: "identity", category: "category", needGrams: "need_grams", confirmedStockGrams: "confirmed_stock_grams",
  buyGrams: "buy_grams", packageGrams: "package_grams", purchaseConversionStatus: "purchase_conversion_status",
  sources: "sources", pinned: "pinned", checked: "checked", note: "note", storePlaceId: "store_place_id",
};
const pickCols = (patch: Db, map: Record<string, string>): Db =>
  Object.fromEntries(Object.entries(patch).flatMap(([k, v]) => v !== undefined && map[k] ? [[map[k], v]] : []));
const byName = new Intl.Collator("en").compare;

async function idempotentInsert<T>(
  client: SupabaseClient, table: string, userId: string, requestId: string,
  row: Db, map: (r: Db) => T, fp?: string, onOtherUnique?: () => never, onError?: (e: { code?: string }) => void,
): Promise<{ value: T; created: boolean }> {
  const findPrior = async () => {
    const res = await client.from(table).select("*").eq("user_id", userId).eq("request_id", requestId).maybeSingle();
    if (res.error) issue(res.error);
    if (!res.data) return null;
    if (fp !== undefined && res.data.create_fingerprint !== fp) keyConflict();
    return { value: map(res.data as Db), created: false };
  };
  const prior = await findPrior();
  if (prior) return prior;
  const res = await client.from(table).insert(row).select("*").single();
  if (res.error) {
    if (res.error.code === "23505") { const w = await findPrior(); if (w) return w; if (onOtherUnique) onOtherUnique(); }
    onError?.(res.error); issue(res.error);
  }
  return { value: map(res.data as Db), created: true };
}

async function casUpdate(
  client: SupabaseClient, table: string, match: Db, expectedRevision: number,
  values: Db, select: string, onError?: (e: { code?: string }) => void,
): Promise<{ updated: Db | null; current: Db | null }> {
  let uq = client.from(table).update(values);
  for (const [k, v] of Object.entries(match)) uq = uq.eq(k, v);
  const res = await uq.eq("rev", expectedRevision).is("deleted_at", null).select(select).maybeSingle();
  if (res.error) { onError?.(res.error); issue(res.error); }
  if (res.data) return { updated: res.data as unknown as Db, current: null };
  let cq = client.from(table).select(select);
  for (const [k, v] of Object.entries(match)) cq = cq.eq(k, v);
  const cur = await cq.maybeSingle();
  if (cur.error) issue(cur.error);
  return { updated: null, current: cur.data as unknown as Db | null };
}

export async function listPeriods(client: SupabaseClient, userId: string, start?: string, end?: string): Promise<ShoppingPeriod[]> {
  let q = client.from("shopping_periods").select("*").eq("user_id", userId).is("deleted_at", null)
    .order("start_date", { ascending: false }).order("updated_at", { ascending: false }).order("id").limit(52);
  if (start) q = q.gte("end_date", start);
  if (end) q = q.lte("start_date", end);
  const res = await q;
  if (res.error) issue(res.error);
  return (res.data ?? []).map((r) => period(r as Db));
}

export async function createPeriod(client: SupabaseClient, userId: string, draft: PeriodDraft, requestId: string): Promise<ShoppingPeriod> {
  const row: Db = { user_id: userId, request_id: requestId, ...pickCols(draft as unknown as Db, PERIOD_COLS) };
  if (draft.mealPeople !== undefined) row.meal_people = normalizeMealPeople(draft.mealPeople) ?? null;
  return (await idempotentInsert(client, "shopping_periods", userId, requestId, row, period)).value;
}

export async function getPeriod(client: SupabaseClient, userId: string, id: string) {
  const root = await client.from("shopping_periods").select("*").eq("id", id).eq("user_id", userId).is("deleted_at", null).maybeSingle();
  if (root.error) issue(root.error);
  if (!root.data) absent();
  const keyset = (table: string) => (after: string | null, limit: number) => {
    let q = client.from(table).select("*", { count: "exact" }).eq("user_id", userId).eq("period_id", id).is("deleted_at", null);
    if (after !== null) q = q.gt("id", after);
    return q.order("id").limit(limit) as unknown as PromiseLike<PageOf<Db>>;
  };
  const [rows, dated] = await Promise.all([readAllPages<Db>(keyset("shopping_lines")), readAllPages<Db>(keyset("shopping_purchase_windows"))]);
  rows.rows.sort((a, b) => byName(String(a.name), String(b.name)) || String(a.id).localeCompare(String(b.id)));
  const lines = rows.rows.map(line);
  const nameById = new Map(lines.filter((i) => i.origin === "plan").map((i) => [i.id, i.name]));
  const purchaseWindows = dated.rows.map(purchaseWindow).filter((i) => nameById.has(i.lineId))
    .sort((a, b) => a.windowStartDate.localeCompare(b.windowStartDate)
      || byName(nameById.get(a.lineId) ?? "", nameById.get(b.lineId) ?? "") || a.lineId.localeCompare(b.lineId));
  return { period: period(root.data as Db), lines, purchaseWindows, readComplete: rows.complete && dated.complete };
}

export async function patchPurchaseWindow(client: SupabaseClient, userId: string,
  periodId: string, windowId: string, expectedRevision: number, requestId: string, patch: PurchaseWindowPatch): Promise<ShoppingPurchaseWindow> {
  const res = await client.rpc("shopping_patch_purchase_window", {
    p_period_id: periodId, p_window_id: windowId, p_expected_revision: expectedRevision, p_request_id: requestId, p_patch: patch,
  });
  if (res.error) issue(res.error);
  const r = res.data as { status?: string; purchaseWindow?: Db } | null;
  if (r?.status === "idempotency_conflict") keyConflict();
  if (r?.status === "stale_revision") stale();
  if (r?.status === "not_found") absent();
  if (r?.status !== "ok" || !r.purchaseWindow || r.purchaseWindow.user_id !== userId
    || r.purchaseWindow.period_id !== periodId || r.purchaseWindow.id !== windowId) issue(new Error("Invalid purchase-window response"));
  return purchaseWindow(r.purchaseWindow);
}

export async function patchPeriod(client: SupabaseClient, userId: string, id: string,
  expectedRevision: number, requestId: string, patch: PeriodPatch): Promise<ShoppingPeriod> {
  const values: Db = { rev: expectedRevision + 1, last_request_id: requestId, updated_at: new Date().toISOString(), ...pickCols(patch, PERIOD_COLS) };
  if (patch.mealPeople !== undefined) values.meal_people = normalizeMealPeople(patch.mealPeople) ?? null;
  const { updated, current } = await casUpdate(client, "shopping_periods", { id, user_id: userId }, expectedRevision, values, "*");
  if (updated) return period(updated);
  if (!current || current.deleted_at) absent();
  if (current.last_request_id === requestId) {
    const stored = period(current) as unknown as Db;
    const same = Object.entries(patch).filter(([, v]) => v !== undefined).every(([k, v]) =>
      k === "mealPeople" ? canonical(normalizeMealPeople(stored[k]) ?? null) === canonical(normalizeMealPeople(v) ?? null)
        : canonical(stored[k]) === canonical(v));
    if (same) return stored as unknown as ShoppingPeriod;
  }
  stale();
}

export async function deletePeriod(client: SupabaseClient, userId: string, id: string, expectedRevision: number, requestId: string): Promise<void> {
  const now = new Date().toISOString();
  const { updated, current } = await casUpdate(client, "shopping_periods", { id, user_id: userId }, expectedRevision,
    { deleted_at: now, rev: expectedRevision + 1, last_request_id: requestId, updated_at: now }, "id,deleted_at,last_request_id");
  if (updated) return;
  if (!current || (current.deleted_at && current.last_request_id !== requestId)) absent();
  if (current.deleted_at) return;
  stale();
}

export const createLine = async (client: SupabaseClient, userId: string, periodId: string, draft: LineDraft, requestId: string) =>
  (await createLineOnce(client, userId, periodId, draft, requestId)).line;

export async function createLineOnce(client: SupabaseClient, userId: string, periodId: string,
  draft: LineDraft, requestId: string): Promise<{ line: ShoppingLine; created: boolean }> {
  await getPeriod(client, userId, periodId);
  const fp = createFingerprint({ periodId, draft });
  const row: Db = { period_id: periodId, user_id: userId, origin: draft.origin, request_id: requestId, create_fingerprint: fp, ...pickCols(draft as unknown as Db, LINE_COLS) };
  const { value, created } = await idempotentInsert(client, "shopping_lines", userId, requestId, row, line, fp, undefined,
    (e) => { if (e.code === "23503" && draft.storePlaceId) issue(unknownStore()); });
  return { line: value, created };
}

/** A manual line with another name is another food. An app version that does not say so would leave the first food's record on it,
 * and the food rules and the recall reports would answer for the wrong food. */
async function otherFood(client: SupabaseClient, userId: string, id: string, patch: LinePatch): Promise<Db> {
  if (patch.name === undefined || patch.identity !== undefined) return {};
  const held = await client.from("shopping_lines").select("name, origin").eq("id", id).eq("user_id", userId).maybeSingle();
  if (held.error) issue(held.error);
  return held.data?.origin === "manual" && namesOtherFood(held.data.name, patch.name)
    ? { identity: null, purchase_conversion_status: patch.purchaseConversionStatus ?? "unknown" } : {};
}
export async function patchLine(client: SupabaseClient, userId: string, periodId: string,
  id: string, expectedRevision: number, requestId: string, patch: LinePatch, remove = false): Promise<ShoppingLine> {
  const live = await client.from("shopping_periods").select("id").eq("id", periodId).eq("user_id", userId).is("deleted_at", null).maybeSingle();
  if (live.error) issue(live.error);
  if (!live.data) absent();
  const now = new Date().toISOString();
  const values: Db = { rev: expectedRevision + 1, last_request_id: requestId, updated_at: now, ...pickCols(patch, LINE_COLS), ...await otherFood(client, userId, id, patch), ...(remove ? { deleted_at: now } : {}) };
  const { updated, current } = await casUpdate(client, "shopping_lines", { id, user_id: userId, period_id: periodId }, expectedRevision, values, "*",
    (e) => { if (e.code === "23503") issue(unknownStore()); });
  if (updated) return line(updated);
  if (!current) absent();
  if (current.deleted_at) { if (remove && current.last_request_id === requestId) return line(current); absent(); }
  if (!remove && current.last_request_id === requestId) return line(current);
  stale();
}

export async function listPantry(client: SupabaseClient, userId: string): Promise<PantryItem[]> {
  const res = await client.from("shopping_pantry").select("*").eq("user_id", userId).is("deleted_at", null).order("name");
  if (res.error) issue(res.error);
  return (res.data ?? []).map((r) => pantry(r as Db));
}

export async function putPantry(client: SupabaseClient, userId: string,
  draft: PantryDraft & { id?: string }, expectedRevision: number | null, requestId: string, source: PantryItem["source"] = "manual"): Promise<PantryItem> {
  if (!draft.id) {
    const fp = createFingerprint({ name: draft.name, identity: draft.identity, confirmedGrams: draft.confirmedGrams });
    return (await idempotentInsert(client, "shopping_pantry", userId, requestId, {
      user_id: userId, name: draft.name, identity: draft.identity, confirmed_grams: draft.confirmedGrams, source, request_id: requestId, create_fingerprint: fp,
    }, pantry, fp, duplicateStock)).value;
  }
  if (expectedRevision === null) stale();
  const now = new Date().toISOString();
  const { updated, current } = await casUpdate(client, "shopping_pantry", { id: draft.id, user_id: userId }, expectedRevision, {
    name: draft.name, identity: draft.identity, confirmed_grams: draft.confirmedGrams,
    confirmed_at: now, rev: expectedRevision + 1, last_request_id: requestId, updated_at: now,
  }, "*", (e) => { if (e.code === "23505") duplicateStock(); });
  if (updated) return pantry(updated);
  if (!current || current.deleted_at) absent();
  if (current.last_request_id === requestId) return pantry(current);
  stale();
}

export async function removePantry(client: SupabaseClient, userId: string, id: string, expectedRevision: number, requestId: string): Promise<void> {
  const { updated, current } = await casUpdate(client, "shopping_pantry", { id, user_id: userId }, expectedRevision,
    { deleted_at: new Date().toISOString(), rev: expectedRevision + 1, last_request_id: requestId }, "id,last_request_id");
  if (updated) return;
  if (!current) absent();
  if (current.last_request_id === requestId) return;
  stale();
}
