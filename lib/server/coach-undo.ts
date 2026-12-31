/** Server-recorded coach Undo (`coach_action_undos`, receipts, taste receipts, and avoid/rule guards). */
import type { SupabaseClient } from "@supabase/supabase-js";
import { newLines } from "@/lib/coach/line-diff";
import { expectedRevOf, inverseOf, isPhoneUndoable, isServerUndoable, receiptServerUndoable, tasteServerUndoable,
  UNDO_ERRORS, UNDO_INVERSE_MAX_BYTES, type CoachUndoPage, type CoachUndoView, type RecordUndoRequest }
  from "@/lib/coach/undo-types";
import { genericCard, receiptCard, tasteCard, type ReceiptRow, type TasteReceiptRow } from "@/lib/coach/undo-receipt-card";
import { normalizeFoodName } from "@/lib/foods/normalize";
import { avoidFamilies, inAvoidFamily } from "@/lib/foods/world/admission";
import { HttpError } from "@/lib/server/auth";
import { readAvoidNames } from "@/lib/server/avoid-list";
import { escapeLike, isRecord } from "@/lib/server/coach-helpers";
import { fetchAllChunked, fetchAllRows } from "@/lib/server/paged-read";
import { loadShoppingRuleContext } from "@/lib/server/shopping-rule-marks";
import { hasActiveRules, shoppingRuleMark, type MarkableItem } from "@/lib/shopping/rule-marks";
import type { FoodComponent } from "@/lib/types";

const TABLE = "coach_action_undos", COLUMNS = "id, user_id, thread_id, message_id, action_id, kind, inverse, expected_rev, created_at, undone_at, expires_at, record_mode, source_check";
const RECEIPT_COLUMNS = "id, action_id, kind, source, source_check, applied", TASTE_RECEIPT_COLUMNS = "id, action_id, added_dislikes, added_cuisines";
export const LIST_LIMIT = 500;
const LIST_KINDS = new Set(["add_to_avoid", "remove_from_avoid", "add_to_eats", "remove_from_eats"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CURSOR_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;
const NO_AVOID = { refIds: new Set<string>(), names: new Set<string>(), foodDbIds: new Set<string>() }, LEFT = "so Undo left that meal alone.";

export type UndoRow = {
  id: string; user_id: string; thread_id: string | null; message_id: string | null;
  action_id: string; kind: string; inverse: Record<string, unknown>; expected_rev: number | null;
  created_at: string; undone_at: string | null; expires_at: string; record_mode?: string | null; source_check?: string | null;
};
export type UndoCursor = { createdAt: string; id: string };
export type UndoFilter = { threadId?: string; messageId?: string; actionId?: string; before?: UndoCursor };
type RpcAnswer = { status: "undone" | "not_found" | "already_undone" | "expired"; undone_at?: string };
type RecordAnswer = { status: "ok"; row: UndoRow } | { status: "unknown_action" | "kind_mismatch" | "target_mismatch" };

const isReceiptRecord = (row: UndoRow) => row.record_mode === "receipt_v1";
const isTasteRecord = (row: UndoRow) => row.record_mode === "taste_v1";
const dbError = (message: string, cause: unknown) => new HttpError(500, "undo_store_failed", message, { cause });
const mealTarget = (kind: string, src: Record<string, unknown> | undefined) =>
  kind === "log_meal" && typeof src?.date === "string" && typeof src.entryId === "string"
    ? { target: { date: src.date, entryId: src.entryId } } : {};

const RPC_ERRORS: Record<string, [number, string, string]> = {
  undo_conflict: [409, UNDO_ERRORS.conflict, "That has changed since, so Undo left it alone."],
  undo_not_synced: [409, UNDO_ERRORS.notSynced, "That change has not reached the server yet. Undo it on the phone that made it."],
  undo_local_only: [422, UNDO_ERRORS.localOnly, "This change can only be undone on the phone that made it."],
  undo_receipt_mismatch: [409, UNDO_ERRORS.receiptMismatch, "That no longer matches what the coach changed, so Undo left it alone."],
  undo_receipt_inconsistent: [422, UNDO_ERRORS.receiptInconsistent, "This change can only be undone on the phone that made it."],
  undo_source_mismatch: [422, UNDO_ERRORS.sourceMismatch, "This change can only be undone on the phone that made it."],
  undo_receipt_record: [409, UNDO_ERRORS.receiptRecord, "This was recorded by the server. Undo it from the list."],
};
const rpcError = (key: keyof typeof RPC_ERRORS) => new HttpError(...RPC_ERRORS[key]);
const knownRefusal = (error: unknown) => {
  const msg = String((error as { message?: unknown } | null)?.message ?? "");
  const key = Object.keys(RPC_ERRORS).find((code) => msg.includes(code));
  return key ? rpcError(key) : null;
};

export function toUndoView(row: UndoRow, now: Date = new Date(), receipt: ReceiptRow | null = null, tasteReceipt: TasteReceiptRow | null = null): CoachUndoView {
  const expired = Date.parse(row.expires_at) <= now.getTime();
  const base = { id: row.id, actionId: row.action_id, kind: row.kind, threadId: row.thread_id,
    messageId: row.message_id, createdAt: row.created_at, expiresAt: row.expires_at, undoneAt: row.undone_at, expired };
  if (isTasteRecord(row)) { const card = tasteCard(tasteReceipt); return { ...base, card, serverUndoable: tasteServerUndoable(base, card) }; }
  if (isReceiptRecord(row)) {
    const card = receiptCard({ kind: row.kind, createdAt: row.created_at, sourceCheck: row.source_check ?? null }, receipt);
    return { ...base, card, serverUndoable: receiptServerUndoable(base, card),
      ...mealTarget(row.kind, card.type === "receipt" && card.complete ? receipt?.applied : undefined) };
  }
  const serverUndoable = !expired && isServerUndoable(row.kind, row.inverse);
  return { ...base, card: genericCard(row.kind), serverUndoable, ...mealTarget(row.kind, row.inverse),
    ...(!serverUndoable && !expired && row.undone_at === null && isPhoneUndoable(row.kind, row.inverse) ? { phoneUndoable: true } : {}) };
}

async function fetchReceiptMap<T extends { action_id: string }>(
  client: SupabaseClient, userId: string, table: string, columns: string, actionIds: string[], lowerKey = false,
): Promise<Map<string, T>> {
  if (!actionIds.length) return new Map();
  try {
    const rows = await fetchAllChunked<string, T>(actionIds, (batch, from, to) => client.from(table).select(columns)
      .eq("user_id", userId).in("action_id", batch).order("id", { ascending: true }).range(from, to)
      .then(({ data, error }) => ({ data: data as unknown as T[] | null, error })));
    return new Map(rows.map((r) => [lowerKey ? r.action_id.toLowerCase() : r.action_id, r]));
  } catch (error) { throw dbError("Could not read the undo receipts.", error); }
}

const receiptsFor = (client: SupabaseClient, userId: string, rows: readonly UndoRow[]) =>
  fetchReceiptMap<ReceiptRow>(client, userId, "coach_action_receipts", RECEIPT_COLUMNS,
    [...new Set(rows.filter(isReceiptRecord).map((r) => r.action_id))]);

async function viewsOf(client: SupabaseClient, userId: string, rows: readonly UndoRow[], now: Date): Promise<CoachUndoView[]> {
  const [receipts, tasteReceipts] = await Promise.all([
    receiptsFor(client, userId, rows),
    fetchReceiptMap<TasteReceiptRow>(client, userId, "taste_chip_receipts", TASTE_RECEIPT_COLUMNS,
      [...new Set(rows.filter(isTasteRecord).map((r) => r.action_id))].filter((id) => UUID.test(id)), true),
  ]);
  return rows.map((r) => toUndoView(r, now, receipts.get(r.action_id) ?? null, tasteReceipts.get(r.action_id.toLowerCase()) ?? null));
}

async function readById(client: SupabaseClient, userId: string, id: string): Promise<UndoRow | null> {
  const { data, error } = await client.from(TABLE).select(COLUMNS).eq("user_id", userId).eq("id", id).maybeSingle();
  if (error) throw dbError("Could not read the undo record.", error);
  return (data as unknown as UndoRow | null) ?? null;
}

async function runUndo(client: SupabaseClient, row: UndoRow, local: boolean): Promise<UndoRow> {
  const { data, error } = await client.rpc("perform_coach_undo", { p_undo_id: row.id, p_local: local });
  if (error) throw knownRefusal(error) ?? new HttpError(502, "undo_failed", "Undo did not save. Try again.", { cause: error });
  const a = data as RpcAnswer | null;
  if (a?.status === "undone") return { ...row, undone_at: a.undone_at ?? new Date().toISOString() };
  const statusErr: Record<string, [number, string, string]> = {
    already_undone: [409, UNDO_ERRORS.alreadyUndone, "This was already undone."],
    expired: [410, UNDO_ERRORS.expired, "This can no longer be undone."],
    not_found: [404, UNDO_ERRORS.notFound, "No such undo."],
  };
  throw a?.status && statusErr[a.status] ? new HttpError(...statusErr[a.status]) : new HttpError(502, "undo_failed", "Undo did not save. Try again.");
}

function shownLines(value: unknown): FoodComponent[] {
  const ov = isRecord(value) ? value : null;
  if (!ov || ov.cleared === true || ov.removed === true || ov.followPlan === true || !Array.isArray(ov.components)) return [];
  return ov.components.flatMap((line) => isRecord(line) && typeof line.name === "string"
    ? [{ ...line, macros: isRecord(line.macros) ? line.macros : {} } as unknown as FoodComponent] : []);
}

/** Rejects undo (`409 undo_avoid` / `undo_rules`) if restoring a slot reintroduces an avoided or blocked food. */
async function assertNoAvoidedReturn(client: SupabaseClient, userId: string, back: { previous: unknown; applied: unknown }) {
  const returning = [...new Set(newLines(shownLines(back.applied), shownLines(back.previous)).flatMap(({ line, more }) => more ? [line.name] : []))];
  if (!returning.length) return;
  let families: Set<string>;
  try { families = avoidFamilies(await readAvoidNames(client, userId)); }
  catch (error) { throw dbError("Could not check your Avoid list. Try again.", error); }
  const held = returning.find((name) => inAvoidFamily([name], families));
  if (held) throw new HttpError(409, "undo_avoid", `${held} is on your Avoid list now, ${LEFT}`);
  const previous = isRecord(back.previous) ? back.previous : null;
  const recipe = String(previous?.baseMealId ?? "").startsWith("recipe:");
  if (recipe && families.size > 0) {
    const inside = Array.isArray(previous?.ruleIngredients) ? previous.ruleIngredients.filter((n): n is string => typeof n === "string") : [];
    const avoided = inside.find((n) => inAvoidFamily([n], families));
    if (avoided) throw new HttpError(409, "undo_avoid", `${avoided} is on your Avoid list now, ${LEFT}`);
    if (!inside.length) throw new HttpError(409, "undo_rules", `I can’t check ${returning[0]} against your food rules, ${LEFT}`);
  }
  const refsNamed = async (name: string) => {
    const exact = escapeLike(name);
    const [own, named] = await Promise.all([
      fetchAllRows<{ id: string }>((f, t) => client.from("user_foods").select("id")
        .eq("user_id", userId).is("deleted_at", null).ilike("name", exact).order("id").range(f, t)),
      fetchAllRows<{ catalog_food_id: number }>((f, t) => client.from("catalog_food_revisions")
        .select("id,catalog_food_id").eq("is_active", true).ilike("description", exact).order("id").range(f, t)),
    ]);
    let catalog = named.map((r) => r.catalog_food_id);
    if (!catalog.length && !own.length) {
      const { hits } = await (await import("@/lib/server/catalog")).searchFoods(client, { q: name, limit: 25 }, userId);
      catalog = hits.slice(0, 1).map((h) => h.catalogFoodId);
    }
    const readRefs = (kind: "user" | "catalog", col: string, ids: (string | number)[]) =>
      fetchAllChunked<string | number, { id: string }>(ids, (b, f, t) =>
        client.from("food_refs").select("id").eq("kind", kind).in(col, b).order("id").range(f, t));
    return (await Promise.all([readRefs("user", "user_food_id", own.map((r) => r.id)),
      readRefs("catalog", "catalog_food_id", [...new Set(catalog)])])).flat().map((r) => r.id);
  };
  const found = await Promise.allSettled(returning.map(async (name) => ({ name, items: (await refsNamed(name))
    .map((foodRefId): MarkableItem => ({ name, identity: { foodRefId, catalogFoodRevisionId: null, purchaseState: "as_purchased", variantKey: "default" } })) })));
  const lines = found.flatMap((l) => l.status === "fulfilled" ? [l.value] : []);
  const context = await loadShoppingRuleContext(client, userId, lines.flatMap((l) => l.items));
  if (!context.profile || !context.avoid || context.evidence.status !== "ready") throw dbError("Could not check your food rules. Try again.", "rules");
  const failed = found.find((l) => l.status === "rejected");
  if (failed) throw dbError("Could not check your food rules. Try again.", failed.reason);
  if (!hasActiveRules(context.profile, NO_AVOID, context.evidence.preferenceFlags)) return;
  for (const { name, items } of lines) {
    const marks = [{ name, identity: null }, ...items].map((item) => shoppingRuleMark(item, context));
    if (marks.some((m) => m?.verdict === "blocked")) throw new HttpError(409, "undo_rules", `${name} goes against your food rules now, ${LEFT}`);
    if (recipe || !items.length || marks.some((m) => m !== null)) throw new HttpError(409, "undo_rules", `I can’t check ${name} against your food rules, ${LEFT}`);
  }
}

export async function recordUndo(client: SupabaseClient, userId: string, body: RecordUndoRequest, now: Date = new Date()): Promise<CoachUndoView> {
  if (body.token.kind !== body.kind) throw new HttpError(400, "bad_request", "The undo token does not match the action kind.");
  const inverse = inverseOf(body.token);
  delete inverse.nameNorm;
  if (LIST_KINDS.has(body.kind) && typeof inverse.name === "string" && inverse.name.length > 0) inverse.nameNorm = normalizeFoodName(inverse.name);
  if (JSON.stringify(inverse).length > UNDO_INVERSE_MAX_BYTES) throw new HttpError(413, "undo_too_large", "This action's undo record is too large to keep.");
  const { data, error } = await client.rpc("record_coach_undo", {
    p_action_id: body.actionId, p_kind: body.kind, p_inverse: inverse, p_expected_rev: expectedRevOf(body.kind, inverse),
    p_thread_id: body.threadId ?? null, p_undone: body.undone === true,
    p_source_message: body.source?.messageId ?? null, p_source_card: body.source?.cardIndex ?? null,
  });
  if (error) {
    const known = knownRefusal(error);
    if (known?.code === UNDO_ERRORS.receiptRecord) throw known;
    throw dbError("Could not save the undo record.", error);
  }
  const answer = data as RecordAnswer | null;
  if (answer?.status === "ok") return (await viewsOf(client, userId, [answer.row], now))[0];
  if (answer?.status === "unknown_action") throw new HttpError(404, "unknown_action", "No coach message carries that action.");
  if (answer?.status === "kind_mismatch") throw new HttpError(409, "undo_kind_mismatch", "That action was recorded as another kind.");
  if (answer?.status === "target_mismatch") throw new HttpError(409, "undo_target_mismatch", "The undo token names another target than the action.");
  throw dbError("Could not save the undo record.", answer);
}

export const encodeCursor = (row: Pick<UndoRow, "created_at" | "id">): string => `${row.created_at},${row.id}`;
export function decodeCursor(value: string): UndoCursor | null {
  const at = value.lastIndexOf(",");
  if (at <= 0) return null;
  const createdAt = value.slice(0, at), id = value.slice(at + 1);
  return CURSOR_INSTANT.test(createdAt) && !Number.isNaN(Date.parse(createdAt)) && UUID.test(id) ? { createdAt, id } : null;
}

export async function listUndos(client: SupabaseClient, userId: string, filter: UndoFilter, now: Date = new Date()): Promise<CoachUndoPage> {
  let query = client.from(TABLE).select(COLUMNS).eq("user_id", userId);
  if (filter.threadId) query = query.eq("thread_id", filter.threadId);
  if (filter.messageId) query = query.eq("message_id", filter.messageId);
  if (filter.actionId) query = query.eq("action_id", filter.actionId);
  if (filter.before) {
    const { createdAt, id } = filter.before;
    query = query.or(`created_at.lt."${createdAt}",and(created_at.eq."${createdAt}",id.lt.${id})`);
  }
  const { data, error } = await query.order("created_at", { ascending: false }).order("id", { ascending: false }).limit(LIST_LIMIT + 1);
  if (error) throw dbError("Could not read the undo records.", error);
  const fetched = (data as unknown as UndoRow[] | null) ?? [];
  const rows = fetched.slice(0, LIST_LIMIT), views = await viewsOf(client, userId, rows, now);
  // Only the read of one change carries what a phone needs to undo it.
  const undos = filter.actionId ? views.map((view, i) => (view.phoneUndoable ? { ...view, token: rows[i].inverse } : view)) : views;
  return { undos, next: fetched.length > LIST_LIMIT ? encodeCursor(rows[rows.length - 1]) : null };
}

export async function performUndo(
  client: SupabaseClient, userId: string, id: string, opts: { local?: boolean } = {}, now: Date = new Date(),
): Promise<CoachUndoView> {
  const row = await readById(client, userId, id);
  if (!row) throw new HttpError(404, UNDO_ERRORS.notFound, "No such undo.");
  if (isTasteRecord(row)) {
    if (opts.local) throw rpcError("undo_receipt_record");
    await runUndo(client, row, false);
    return (await viewsOf(client, userId, [await readById(client, userId, id) ?? row], now))[0];
  }
  if (isReceiptRecord(row)) {
    if (opts.local) throw rpcError("undo_receipt_record");
    const receipts = await receiptsFor(client, userId, [row]);
    if (row.kind === "set_slot_meal" && !row.undone_at) {
      const applied = receipts.get(row.action_id)?.applied;
      await assertNoAvoidedReturn(client, userId, { previous: applied?.before, applied: applied?.after });
    }
    return toUndoView(await runUndo(client, row, false), now, receipts.get(row.action_id) ?? null);
  }
  const view = toUndoView(row, now);
  if (!opts.local && !view.undoneAt && !view.expired && !view.serverUndoable) throw rpcError("undo_local_only");
  if (!opts.local && view.serverUndoable && !view.undoneAt && (row.kind === "skip_slot" || row.kind === "restore_slot")) {
    await assertNoAvoidedReturn(client, userId, { previous: row.inverse.previous, applied: row.inverse.applied });
  }
  return toUndoView(await runUndo(client, row, opts.local === true), now);
}
