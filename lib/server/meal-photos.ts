/** The meals that were logged with a photo, for a range of days. It reads what was eaten; the picture itself stays in the private bucket. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { MAX_PHOTOS, type MealPhoto } from "@/lib/coach/blocks/photos";
import { checkDays } from "@/lib/server/coach-body";
import { clockIn, foodNamesFor } from "@/lib/server/day-context";

type Row = { id: string; local_date: string; eaten_at: string; log_items: { seq: number; food_ref_id: string }[] };
const NAMED = 2, UNNAMED = "Meal";
function titleOf(row: Row, names: ReadonlyMap<string, string>): string {
  const foods = [...row.log_items].sort((a, b) => a.seq - b.seq).flatMap((i) => names.get(i.food_ref_id) ?? []);
  const rest = row.log_items.length - Math.min(foods.length, NAMED);
  return (foods.length ? `${foods.slice(0, NAMED).join(", ")}${rest > 0 ? ` and ${rest} more` : ""}` : UNNAMED).slice(0, 160).replace(/[\uD800-\uDBFF]$/, ""); // Never half of an emoji: the database refuses it.
}

/** Oldest first. With more than the card holds, the newest stay and `older` is true. */
export async function mealPhotos(
  client: SupabaseClient, userId: string, { from, to }: { from: string; to: string }, tz: string,
): Promise<{ photos: MealPhoto[]; older: boolean }> {
  checkDays(from, to);
  const { data, error } = await client.from("log_entries")
    .select("id, local_date, eaten_at, log_items(seq, food_ref_id), media_objects!inner(entry_id)")
    .eq("user_id", userId).is("deleted_at", null).gte("local_date", from).lte("local_date", to)
    .eq("media_objects.user_id", userId).eq("media_objects.kind", "image").is("media_objects.deleted_at", null)
    .order("eaten_at", { ascending: false }).limit(MAX_PHOTOS + 1);
  if (error) throw error;
  const rows = (data ?? []) as unknown as Row[], kept = rows.slice(0, MAX_PHOTOS).reverse();
  const names = await foodNamesFor(client, [...new Set(kept.flatMap((r) => r.log_items.map((i) => i.food_ref_id)))]).catch((e: unknown) => {
    console.error("[meal-photos] food names unreadable; photos shown without them", { error: e });
    return new Map<string, string>();
  });
  return { older: rows.length > MAX_PHOTOS, photos: kept.map((r) => ({ entryId: r.id, date: r.local_date, at: clockIn(r.eaten_at, tz), title: titleOf(r, names) })) };
}
