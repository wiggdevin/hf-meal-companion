import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { historyScores, historyWindowStart, type HistoryLog, type HistoryScores } from "@/lib/meals/history";
import { OCCASIONS, type Occasion } from "@/lib/meals/occasion";
import { ID_BATCH, readByDateChunks, readByIdBatches } from "@/lib/server/date-chunks";
import { fetchByKeyChunks } from "@/lib/server/paged-read";

export type HistoryFood = {
  id: string; userRefId: string | null; catalogRefId: string | null;
  userFoodId: string | null; catalogFoodId: number | null;
};
type EntryRow = { id: string; local_date: string; occasion: string; rev: number };
type ItemRow = { entry_id: string; food_ref_id: string };
type RefRow = { id: string; kind: string; catalog_food_id: number | null; user_food_id: string | null };

const isOccasion = (v: string): v is Occasion => (OCCASIONS as readonly string[]).includes(v);
const sha = (text: string, len: number) => createHash("sha256").update(text).digest("hex").slice(0, len);

export async function readOccasionHistory(
  client: SupabaseClient, userId: string, foods: readonly HistoryFood[], today: string,
): Promise<{ logs: HistoryLog[]; watermark: string }> {
  const entries = (await readByDateChunks(historyWindowStart(today), today, async (start, end) => {
    const { data, error } = await client.from("log_entries").select("id,local_date,occasion,rev")
      .eq("user_id", userId).is("deleted_at", null).not("occasion", "is", null)
      .gte("local_date", start).lte("local_date", end);
    if (error) throw error;
    return (data ?? []) as EntryRow[];
  })).filter((r) => isOccasion(r.occasion));
  const watermark = sha(entries.map((r) => `${r.id}:${r.rev}:${r.occasion}:${r.local_date}`).sort().join("\n"), 32);
  if (!entries.length || !foods.length) return { logs: [], watermark };
  const byRef = new Map<string, string>(); const byUserFood = new Map<string, string>(); const byCatalog = new Map<number, string>();
  const setNew = <K>(m: Map<K, string>, k: K | null, v: string) => { if (k !== null && !m.has(k)) m.set(k, v); };
  for (const f of [...foods].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    setNew(byRef, f.userRefId, f.id); setNew(byRef, f.catalogRefId, f.id);
    setNew(byUserFood, f.userFoodId, f.id); setNew(byCatalog, f.catalogFoodId, f.id);
  }
  const items = await readByIdBatches(entries.map((r) => r.id), async (batch) => {
    const { data, error } = await client.from("log_items").select("entry_id,food_ref_id").in("entry_id", batch);
    if (error) throw error;
    return (data ?? []) as ItemRow[];
  }, ID_BATCH);
  const unknown = [...new Set(items.map((i) => i.food_ref_id).filter((ref) => !byRef.has(ref)))];
  const refs = await fetchByKeyChunks<string, RefRow>(unknown, (batch) =>
    client.from("food_refs").select("id,kind,catalog_food_id,user_food_id").in("id", batch), ID_BATCH);
  for (const ref of refs) {
    const food = (ref.user_food_id ? byUserFood.get(ref.user_food_id) : undefined)
      ?? (ref.catalog_food_id !== null ? byCatalog.get(ref.catalog_food_id) : undefined);
    if (food) byRef.set(ref.id, food);
  }
  const itemsMark = sha(items.map((i) => `${i.entry_id}:${i.food_ref_id}`).sort().join("\n"), 16);
  const entryById = new Map(entries.map((r) => [r.id, r]));
  const logs: HistoryLog[] = [];
  for (const item of items) {
    const entry = entryById.get(item.entry_id);
    const food = byRef.get(item.food_ref_id);
    if (entry && food) logs.push({ food, occasion: entry.occasion as Occasion, localDate: entry.local_date });
  }
  return { logs, watermark: `${watermark}.${itemsMark}` };
}
export async function historyAffinity(
  client: SupabaseClient, userId: string, foods: readonly HistoryFood[], today: string,
): Promise<{ scores: HistoryScores; watermark: string }> {
  const { logs, watermark } = await readOccasionHistory(client, userId, foods, today);
  return { scores: historyScores(logs, today), watermark };
}
