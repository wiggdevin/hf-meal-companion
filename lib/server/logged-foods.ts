/** The foods of one logged meal, for an action of the coach that changes their amounts. */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { LoggedFoods } from "@/lib/coach/actions/spec";
import { loggedInWords } from "@/lib/log/entry-row";
import { foodNamesFor } from "@/lib/server/day-context";

type Row = { title: string | null; method: string; media_ref: string | null; log_items: { id: string; seq: number; grams: number | null; food_ref_id: string }[] };

export async function loggedFoods(client: SupabaseClient, userId: string, entryId: string): Promise<LoggedFoods | null> {
  const { data, error } = await client.from("log_entries").select("title, method, media_ref, log_items(id, seq, grams, food_ref_id)")
    .eq("user_id", userId).eq("id", entryId).is("deleted_at", null).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const row = data as unknown as Row, items = [...row.log_items].sort((a, b) => a.seq - b.seq);
  const names = await foodNamesFor(client, [...new Set(items.map((item) => item.food_ref_id))]);
  return { title: row.title ?? "", correctable: loggedInWords(row), foods: items.map(({ id, grams, food_ref_id }) => ({ itemId: id, name: names.get(food_ref_id) ?? "(unknown food)", grams })) };
}
