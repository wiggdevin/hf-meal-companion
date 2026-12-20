/** Log snapshot math, commit request builder, and account-scoped food-ref cache. */
import { browserClient } from "@/lib/supabase/client";
import { currentAccountOrNull, type AccountHandle } from "@/lib/device/account";
import { readAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { withAccount } from "@/lib/device/account-supabase";
import { MACRO_CODES, NUTRIENT_UNITS, type NutrientCode } from "@/lib/nutrients/codes";
import { itemKcal } from "@/lib/nutrients/energy";
import { computeSnapshot, type Snapshot } from "@/lib/nutrients/snapshot";
import { localDateFor, type LogCommitRequest, type LogItemInput } from "@/lib/log/contract";
import type { CachedRevision } from "@/lib/db/catalog-cache";
import type { SlotId } from "@/lib/types";
export type MacroStrip = { kcal: number; protein: number; carbs: number; fat: number; fiber: number };
export type FoodRefFailureReason = "signed_out" | "rpc_error";
export const snapshotFor = (revision: CachedRevision, grams: number): Snapshot =>
  computeSnapshot(revision.per_100g as Record<NutrientCode, number | null>, grams, {
    source: revision.source, source_version: revision.version_label, revision_id: revision.revision_id, units: NUTRIENT_UNITS,
  });
const round1 = (n: number) => Math.round(n * 10) / 10;
export function liveStrip(revision: CachedRevision, grams: number): MacroStrip {
  const s = snapshotFor(revision, grams);
  const at = (code: NutrientCode) => s[code]?.amount ?? 0;
  return {
    kcal: Math.round(itemKcal(s) ?? 0),
    protein: round1(at(MACRO_CODES.protein)), carbs: round1(at(MACRO_CODES.carbs)),
    fat: round1(at(MACRO_CODES.fat)), fiber: round1(at(MACRO_CODES.fiber)),
  };
}
export function localDateOf(at: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${at.getFullYear()}-${p(at.getMonth() + 1)}-${p(at.getDate())}`;
}
export function buildCommitRequest(args: {
  entryId: string; eatenAt: Date; tz: string; slot: SlotId | "snack"; note?: string;
  title?: string | null; baseRev?: number; method?: LogCommitRequest["method"];
  items: {
    id: string; foodRefId: string; revision: { revision_id: number | null }; grams: number | null;
    qty: number; unit: string; portionId?: number | null; wasEdited?: boolean;
    confidence?: number; perUnit?: Record<string, number>;
  }[];
}): LogCommitRequest {
  const items: LogItemInput[] = args.items.map((item, i) => ({
    id: item.id, seq: i + 1, food_ref_id: item.foodRefId, qty: item.qty, unit: item.unit,
    grams: item.grams, portion_id: item.portionId ?? null,
    food_revision_id: item.revision.revision_id, was_edited: item.wasEdited ?? false,
    ...(item.confidence !== undefined ? { confidence: item.confidence } : {}),
    ...(item.grams === null && item.perUnit ? { per_unit: item.perUnit } : {}),
  }));
  const eatenAtIso = args.eatenAt.toISOString();
  const req: LogCommitRequest = {
    entry_id: args.entryId, eaten_at: eatenAtIso, tz: args.tz,
    local_date: localDateFor(eatenAtIso, args.tz) ?? localDateOf(args.eatenAt),
    slot: args.slot, method: args.method ?? "search", items,
  };
  if (args.baseRev !== undefined) req.base_rev = args.baseRev;
  if (args.title === null) req.title = null;
  else if (args.title?.trim()) req.title = args.title.trim().slice(0, 80);
  if (args.note?.trim()) req.note = args.note.trim();
  return req;
}
const REF_NAME = "food-refs";
const refCache = new Map<string, string>();
export const resetFoodRefCache = (): void => { refCache.clear(); };
function readRefs(h: AccountHandle): Record<string, string> {
  try { return JSON.parse(readAccountItem(h, REF_NAME) ?? "{}") as Record<string, string>; } catch { return {}; }
}
export function cachedFoodRef(key: string, h: AccountHandle | null = currentAccountOrNull()): string | null {
  if (h === null) return null;
  const memo = refCache.get(key) ?? readRefs(h)[key];
  if (memo) refCache.set(key, memo);
  return memo ?? null;
}
export function rememberFoodRef(key: string, id: string, h: AccountHandle | null = currentAccountOrNull()): void {
  if (h === null) return;
  refCache.set(key, id);
  writeAccountItem(h, REF_NAME, JSON.stringify({ ...readRefs(h), [key]: id }));
}
export async function resolveFoodRef(
  catalogFoodId: number, onFailure?: (reason: FoodRefFailureReason) => void,
  h: AccountHandle | null = currentAccountOrNull(),
): Promise<string | null> {
  if (h === null) { onFailure?.("signed_out"); return null; }
  const key = `catalog:${catalogFoodId}`;
  const memo = cachedFoodRef(key, h);
  if (memo) return memo;
  const { data, error } = await withAccount(h, (owner) => browserClient().rpc("get_or_create_food_ref", {
    p_user_id: owner, p_kind: "catalog", p_catalog_food_id: catalogFoodId, p_user_food_id: null,
  }));
  if (error || typeof data !== "string") { onFailure?.("rpc_error"); return null; }
  rememberFoodRef(key, data, h);
  return data;
}
export const buildMealCommitRequest = (args: {
  entryId: string; eatenAt: Date; tz: string; slot: SlotId; title?: string | null;
  items: {
    itemId: string; foodRefId: string; revision: CachedRevision; grams: number; qty: number;
    unit: string; portionId: number | null;
  }[];
}): LogCommitRequest => buildCommitRequest({
  ...args, items: args.items.map(({ itemId, ...rest }) => ({ id: itemId, ...rest })),
});
