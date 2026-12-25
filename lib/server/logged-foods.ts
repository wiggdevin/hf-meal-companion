/** The foods of one logged meal, for an action of the coach that changes their amounts. */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { LoggedFoods } from "@/lib/coach/actions/spec";
import { canSendAgain, loggedInWords } from "@/lib/log/entry-row";
import { foodNamesFor } from "@/lib/server/day-context";

type Item = { id: string; seq: number; grams: number | null; food_ref_id: string };

export async function loggedFoods(client: SupabaseClient, userId: string, entryId: string): Promise<LoggedFoods | null> {
  const { data, error } = await client.from("log_entries").select("title, method, media_ref, log_items(*)")
    .eq("user_id", userId).eq("id", entryId).is("deleted_at", null).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const row = data as unknown as { title: string | null; method: string; media_ref: string | null; log_items: Item[] }, items = [...row.log_items].sort((a, b) => a.seq - b.seq);
  const names = await foodNamesFor(client, [...new Set(items.map((item) => item.food_ref_id))]), nameOf = (item: Item) => names.get(item.food_ref_id) ?? "(unknown food)";
  const stuck = items.find((item) => !item.grams || !canSendAgain(item));
  return { title: row.title ?? "", ...(!loggedInWords(row) ? { fixed: "logged_by" } : stuck ? { fixed: { food: nameOf(stuck) } } : {}),
    foods: items.map((item) => ({ itemId: item.id, name: nameOf(item), grams: item.grams ?? 0 })) };
}
