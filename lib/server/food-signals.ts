import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminClient } from "@/lib/server/admin";
import { dbFood } from "@/lib/food-db";
import { SIGNAL_EVENTS_MAX, SIGNAL_SLATE_MAX, signalRow, type FoodSignalEvent } from "@/lib/foods/signals";
import { readByIdBatches } from "@/lib/server/date-chunks";
import { parseFoodKey } from "@/lib/meals/food-key";
import { isUuid } from "@/lib/server/validate";

export type SignalStoreResult = { inserted: number; duplicates: number; rejected: number };
export class SignalStoreError extends Error {
  constructor(public readonly code: string) { super(`record_food_signals_for failed (${code})`); this.name = "SignalStoreError"; }
}
export function issuedFoodKey(key: string): boolean {
  const parsed = parseFoodKey(key);
  return !!parsed && (parsed.kind === "catalog" || isUuid(parsed.id) || dbFood(parsed.id) !== undefined);
}
const accountFoodId = (key: string): string | null => {
  const parsed = parseFoodKey(key);
  return parsed?.kind === "food" && isUuid(parsed.id) ? parsed.id.toLowerCase() : null;
};
export async function ownedFoodKeyCheck(
  client: SupabaseClient, userId: string, events: readonly FoodSignalEvent[],
): Promise<(key: string) => boolean> {
  const ids = [...new Set(events.flatMap((e) => e.offeredKeys).map(accountFoodId).filter((id): id is string => id !== null))];
  if (!ids.length) return issuedFoodKey;
  let owned = new Set<string>();
  try {
    const rows = await readByIdBatches(ids, async (batch) => {
      const { data, error } = await client.from("user_foods").select("id").eq("user_id", userId).in("id", batch);
      if (error) throw new SignalStoreError(error.code ?? "unknown");
      return (data ?? []) as { id: string }[];
    }, SIGNAL_EVENTS_MAX * SIGNAL_SLATE_MAX);
    owned = new Set(rows.map((r) => String(r.id).toLowerCase()));
  } catch (error) {
    console.warn("food signals: owner check failed; account-food keys refused",
      { code: error instanceof SignalStoreError ? error.code : "unexpected" });
  }
  return (key) => { const id = accountFoodId(key); return issuedFoodKey(key) && (id === null || owned.has(id)); };
}

export async function recordFoodSignals(userId: string, events: readonly FoodSignalEvent[]): Promise<SignalStoreResult> {
  const { data, error } = await adminClient().rpc("record_food_signals_for",
    { p_user_id: userId, p_events: events.map(signalRow) });
  if (error) throw new SignalStoreError(error.code ?? "unknown");
  const row = (Array.isArray(data) ? data[0] : data) as Partial<SignalStoreResult> | null;
  const n = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null);
  const [inserted, duplicates, rejected] = [n(row?.inserted), n(row?.duplicates), n(row?.rejected)];
  if (inserted === null || duplicates === null || rejected === null) throw new SignalStoreError("bad_result");
  return { inserted, duplicates, rejected };
}
