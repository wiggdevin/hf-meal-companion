/** Select entries for one-tap re-logs (recent meals, starred food/meal, yesterday in slot). */
import { currentAccountOrNull, type AccountHandle } from "@/lib/device/account";
import type { FavoriteRow } from "@/lib/favorites";
import { canLogAgain, foodsKey, recentMeals, type RecentMeal } from "@/lib/log/recent-meals";
import { getRow } from "@/lib/sync/idb";
import type { LoggedFood, SlotId, StoredDay } from "@/lib/types";

export type YesterdayInSlot = { copy: LoggedFood[]; omitted: LoggedFood[] };

export async function savedMealRefs(mealId: string, h: AccountHandle | null = currentAccountOrNull()): Promise<string[] | null> {
  if (!h) return null;
  try {
    const row = (await getRow(h, "favorites_meals", mealId)) as { deleted_at?: unknown; items?: { food_ref_id?: unknown }[] } | undefined;
    if (!row || row.deleted_at || !Array.isArray(row.items)) return null;
    const refs = row.items.map((item) => item.food_ref_id).filter((ref): ref is string => typeof ref === "string");
    return refs.length > 0 ? refs : null;
  } catch { return null; }
}

export function favoriteRelog(fav: FavoriteRow, days: Record<string, StoredDay>, mealRefs?: readonly string[] | null): RecentMeal | null {
  if (fav.kind === "recipe") return null;
  const all = recentMeals(days, { limit: Number.POSITIVE_INFINITY });
  if (fav.kind === "food") {
    const ref = fav.foodRefId?.toLowerCase();
    return ref ? all.find(({ entry }) => entry.items?.length === 1 && entry.items[0].food_ref_id.toLowerCase() === ref) ?? null : null;
  }
  if (!mealRefs?.length) return null;
  const key = foodsKey(mealRefs);
  return all.find(({ entry }) => foodsKey((entry.items ?? []).map((i) => i.food_ref_id)) === key) ?? null;
}

export function shiftDay(date: string, days: number): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isInteger(days)) return null;
  const at = new Date(`${date}T12:00:00Z`);
  if (Number.isNaN(at.getTime()) || at.toISOString().slice(0, 10) !== date) return null;
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
}

export function yesterdayInSlot(days: Record<string, StoredDay>, date: string, slot: SlotId): YesterdayInSlot {
  const before = shiftDay(date, -1);
  const all = (before ? days[before]?.extras ?? [] : []).filter((entry) => entry.slot === slot);
  return { copy: all.filter(canLogAgain), omitted: all.filter((entry) => !canLogAgain(entry)) };
}

export const sameAsYesterdayKey = (date: string, slot: SlotId) => `same-as-yesterday:${date}:${slot}`;

export function sameAsYesterdayCopy({ copy, omitted }: YesterdayInSlot): string {
  const names = (list: LoggedFood[]) => list.map((e) => e.name).join(", ");
  const copies = `Copies ${names(copy)}.`;
  return omitted.length === 0 ? copies : `${copies} Leaves out ${names(omitted)}, not saved yet or not rebuildable.`;
}

export function relogDetail({ entry, date }: RecentMeal, today: string): string {
  const portion = entry.items && entry.items.length > 1
    ? `${entry.items.length} foods, ${Math.round(entry.grams)} g`
    : entry.portionLabel || `${Math.round(entry.grams)} g`;
  const day = date === today ? "today" : date === shiftDay(today, -1) ? "yesterday"
    : new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
  return `${portion} · ${day}`;
}
