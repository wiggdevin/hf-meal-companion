import type { SupabaseClient } from "@supabase/supabase-js";
import { amountLabel, entryMass, massOf } from "@/lib/log/mass";
import { itemKcal } from "@/lib/nutrients/energy";
import { loadProfile, type ConstraintProfile } from "@/lib/policy/constraints";
import { HttpError } from "@/lib/server/auth";
import { readByDateChunks } from "@/lib/server/date-chunks";
import { fetchAllChunked, fetchAllRows, fetchUpTo } from "@/lib/server/paged-read";
import type { LoggedItem, Macros } from "@/lib/types";

export const isMissingTable = (error: { code?: string } | null): boolean =>
  error?.code === "42P01" || error?.code === "PGRST205";
export const isMissingSchemaOrTable = (error: { code?: string } | null): boolean =>
  isMissingTable(error) || error?.code === "3F000" || error?.code === "PGRST106";
export const isMissingFunction = (error: { code?: string } | null): boolean =>
  error?.code === "42883" || error?.code === "PGRST202";

export function cancellableWait(ms: number): { done: Promise<void>; cancel: () => void } {
  if (!Number.isFinite(ms)) return { done: new Promise(() => undefined), cancel: () => undefined };
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    done: new Promise<void>((resolve) => { timer = setTimeout(resolve, Math.max(0, ms)); }),
    cancel: () => clearTimeout(timer),
  };
}
export async function raceWait(promise: Promise<unknown>, ms: number): Promise<void> {
  const timer = cancellableWait(ms);
  try { await Promise.race([promise, timer.done]); } finally { timer.cancel(); }
}

export const numOrZero = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
export const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
export const sortBySeq = <T extends { seq: number }>(rows: readonly T[]): T[] => [...rows].sort((a, b) => a.seq - b.seq);
export const rowValues = (cols: readonly string[], row: object): (string | number | null)[] =>
  cols.map((c) => (row as Record<string, string | number | null>)[c] ?? null);
export const ownFoodRow = <T extends { id: string; user_id: string }>(
  ref: { user_food_id: string | null; user_foods: T | T[] | null }, userId: string,
): T | null => {
  const row = Array.isArray(ref.user_foods) ? ref.user_foods[0] : ref.user_foods;
  return row?.user_id === userId && row.id === ref.user_food_id ? row : null;
};

export async function readKeysetPages<R>(
  pageSize: number,
  fetchPage: (limit: number) => PromiseLike<{ data: unknown; error: { message?: string } | null }>,
  onRows: (rows: R[]) => void, onError: (error: unknown) => never,
): Promise<void> {
  for (;;) {
    const { data, error } = await fetchPage(pageSize);
    if (error) onError(error);
    const rows = (data ?? []) as R[];
    onRows(rows);
    if (rows.length < pageSize) break;
  }
}

export const abortable = <Q>(query: Q, signal?: AbortSignal): Q => {
  const q = query as Q & { abortSignal?: (s: AbortSignal) => Q };
  return signal && typeof q.abortSignal === "function" ? q.abortSignal(signal) : query;
};
export async function readUserSettings<R>(
  client: SupabaseClient, userId: string, select: string, signal?: AbortSignal,
): Promise<R | null> {
  const { data, error } = await abortable(client.from("user_settings").select(select).eq("user_id", userId), signal).maybeSingle();
  if (error) throw error;
  return (data ?? null) as R | null;
}
export function readTargetProfileRows<R>(
  client: SupabaseClient, userId: string, through: string, signal?: AbortSignal,
): Promise<R[]> {
  return fetchAllRows<R>((from, to) => abortable(
    client.from("target_profiles").select("*").eq("user_id", userId).lte("effective_from", through)
      .order("effective_from", { ascending: true }).order("rev", { ascending: true })
      .order("id", { ascending: true }).range(from, to),
    signal,
  ) as PromiseLike<{ data: R[] | null; error: { message: string } | null }>);
}

export async function readPrefRefIds(
  client: SupabaseClient, userId: string, status: "eats" | "avoid",
): Promise<string[]> {
  const rows = status === "avoid"
    ? await fetchUpTo<{ food_ref_id: string }>(Infinity, (after, size) => {
      const marks = client.from("user_food_prefs").select("food_ref_id")
        .eq("user_id", userId).eq("status", status);
      return (after ? marks.gt("food_ref_id", after.food_ref_id) : marks)
        .order("food_ref_id").range(0, size - 1);
    })
    : await fetchAllRows<{ food_ref_id: string }>((from, to) =>
      client.from("user_food_prefs").select("food_ref_id")
        .eq("user_id", userId).eq("status", status)
        .order("food_ref_id").range(from, to));
  return [...new Set(rows.map((r) => String(r.food_ref_id)))];
}

export function readFoodRefsChunked<R>(client: SupabaseClient, refIds: readonly string[], select: string): Promise<R[]> {
  return fetchAllChunked<string, R>(refIds, (batch, from, to) =>
    client.from("food_refs").select(select).in("id", batch).order("id", { ascending: true }).range(from, to)
      .then((r) => ({ data: r.data as unknown as R[] | null, error: r.error })));
}

export async function loadConstraintProfile(client: SupabaseClient, userId?: string): Promise<ConstraintProfile> {
  let query = client.from("constraint_profiles")
    .select("avoid_allergens, avoid_food_ref_ids, banned_categories, conditions, custom_rules");
  if (userId !== undefined) query = query.eq("user_id", userId);
  const { data, error } = await query.maybeSingle();
  if (error) throw new HttpError(500, "policy_failed", "Your food rules could not be read.");
  return loadProfile(data as Partial<ConstraintProfile> | null);
}

export async function mintCatalogFoodRef(
  client: SupabaseClient, userId: string, catalogFoodId: number,
): Promise<{ data: string | null; error: unknown }> {
  const { data, error } = await client.rpc("get_or_create_food_ref", {
    p_user_id: userId, p_kind: "catalog", p_catalog_food_id: catalogFoodId, p_user_food_id: null,
  });
  return { data: typeof data === "string" ? data : null, error };
}

export function fetchActiveRevisions<R>(client: SupabaseClient, catalogIds: number[], select: string): Promise<R[]> {
  return fetchAllChunked<number, R>(catalogIds, (batch, from, to) =>
    client.from("catalog_food_revisions").select(select).in("catalog_food_id", batch)
      .eq("is_active", true).order("id", { ascending: true }).range(from, to)
      .then((r) => ({ data: r.data as unknown as R[] | null, error: r.error })));
}

export function readPlanDaysRange(
  client: SupabaseClient, userId: string, from: string, to: string, select: string,
): Promise<Record<string, unknown>[]> {
  return readByDateChunks(from, to, async (start, end) => {
    const { data, error } = await client.from("plan_days").select(select)
      .eq("user_id", userId).gte("local_date", start).lte("local_date", end);
    if (error) throw error;
    return (data ?? []) as unknown as Record<string, unknown>[];
  });
}

export type LoggedItemRow = {
  seq: number; grams: number | string | null; food_ref_id: string;
  qty?: number | string | null; unit?: string | null;
  snapshot: Record<string, { amount: number | string | null }> | null; nutrition_partial?: boolean | null;
};

export function mapLoggedItemRow(entryId: string, item: LoggedItemRow, name: string): LoggedItem {
  const grams = massOf(item.grams);
  const amount = grams === null
    ? { grams: null, qty: numOrZero(item.qty), unit: item.unit ?? "each" } : { grams, qty: grams, unit: "g" };
  const s = item.snapshot ?? {};
  const at = (code: string) => numOrZero(s[code]?.amount ?? 0);
  return {
    id: `${entryId}:${item.seq}`, seq: item.seq, food_ref_id: item.food_ref_id, ...amount,
    snapshot: s as LoggedItem["snapshot"], foodId: item.food_ref_id, name,
    portionLabel: grams === null ? amountLabel(amount) : `${Math.round(grams)} g`,
    macros: { kcal: itemKcal(s) ?? 0, protein: at("protein"), carbs: at("carbohydrate"), fat: at("fat_total") },
  };
}

export const sumMacros = (items: readonly LoggedItem[]): Macros =>
  items.reduce((t, i) => ({ kcal: t.kcal + i.macros.kcal, protein: t.protein + i.macros.protein,
    carbs: t.carbs + i.macros.carbs, fat: t.fat + i.macros.fat }), { kcal: 0, protein: 0, carbs: 0, fat: 0 });
export const entryMassFields = (items: LoggedItem[]): { grams: number; massUnknown?: true } => {
  const { grams, massUnknown } = entryMass(items);
  return massUnknown ? { grams, massUnknown: true } : { grams };
};
export async function callCareRpc(
  client: SupabaseClient, fn: string, args: Record<string, unknown>,
  code: string, message: string, badMessage?: string,
): Promise<unknown> {
  const { data, error } = await client.rpc(fn, args);
  if (error) {
    if (badMessage && error.code === "22023") throw new HttpError(400, "bad_request", badMessage);
    throw new HttpError(502, code, message, { cause: error });
  }
  return data;
}
