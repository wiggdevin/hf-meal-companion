/** Recent re-loggable entries derived from this account's local days (pure). */
import type { LoggedFood, StoredDay } from "@/lib/types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_ITEMS = 30;
const MAX_UNIT = 32;

export type RecentMeal = { entry: LoggedFood; date: string };

export function canLogAgain(entry: LoggedFood): boolean {
  if (typeof entry.rev !== "number" || entry.localOnly || entry.notSaved || entry.massUnknown) return false;
  const items = entry.items ?? [];
  return items.length > 0 && items.length <= MAX_ITEMS && items.every((item) =>
    UUID.test(item.food_ref_id) && typeof item.unit === "string" && item.unit.length >= 1 && item.unit.length <= MAX_UNIT
    && typeof item.grams === "number" && Number.isFinite(item.grams) && item.grams > 0
    && Number.isFinite(item.qty) && item.qty > 0);
}

export const foodsKey = (refs: readonly string[]) => [...new Set(refs.map((r) => r.toLowerCase()))].sort().join("|");

export function recentMeals(days: Record<string, StoredDay>, opts: { before?: string; limit?: number } = {}): RecentMeal[] {
  const limit = opts.limit ?? 10;
  const rows: RecentMeal[] = [];
  for (const [date, day] of Object.entries(days)) {
    if (opts.before !== undefined && date >= opts.before) continue;
    for (const entry of day.extras ?? []) if (canLogAgain(entry)) rows.push({ entry, date });
  }
  const time = (row: RecentMeal) => { const t = Date.parse(row.entry.at); return Number.isNaN(t) ? 0 : t; };
  rows.sort((a, b) => time(b) - time(a));
  const seen = new Set<string>();
  const out: RecentMeal[] = [];
  for (const row of rows) {
    const key = foodsKey((row.entry.items ?? []).map((i) => i.food_ref_id));
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(row);
    if (out.length >= limit) break;
  }
  return out;
}

export function loggedBefore(days: Record<string, StoredDay>, refs: readonly (string | null)[], before?: string): RecentMeal | null {
  if (refs.length === 0 || refs.some((ref) => ref === null || !UUID.test(ref))) return null;
  const key = foodsKey(refs as string[]);
  return recentMeals(days, { before, limit: Number.POSITIVE_INFINITY })
    .find((row) => foodsKey((row.entry.items ?? []).map((i) => i.food_ref_id)) === key) ?? null;
}
