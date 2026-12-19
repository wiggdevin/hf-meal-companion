import "server-only";
/** On-hand food names for Plan-sheet chip `on_hand`; read failures degrade to empty per source. */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { OnHandEntry } from "@/lib/coach/suggest-shape";
import { errMsg, readActivePeriodLines, readRecentPantry } from "@/lib/server/plan-shopping-shared";
import { recipeAccessEnabled } from "@/lib/server/recipe-access";
import { lineActiveOn, pantryActiveOn, pantryAmountCounts } from "@/lib/shopping/focus";

const logged = (what: string) => (error: unknown): OnHandEntry[] => {
  console.warn(`plan-on-hand: ${what} read failed: ${errMsg(error)}`);
  return [];
};
export async function readOnHand(client: SupabaseClient, userId: string,
  day: { date: string; zone: string }, stated: readonly string[] = []): Promise<OnHandEntry[]> {
  const entries: OnHandEntry[] = stated.map((name) => ({ name, source: "stated" as const }));
  if (!recipeAccessEnabled(userId)) return entries;
  const [pantry, lines] = await Promise.all([
    readPantry(client, userId, day).catch(logged("pantry")), readLines(client, userId, day.date).catch(logged("lines")),
  ]);
  return [...entries, ...pantry, ...lines];
}
async function readPantry(client: SupabaseClient, userId: string, day: { date: string; zone: string }): Promise<OnHandEntry[]> {
  const rows = await readRecentPantry(client, userId, day.date, "name,confirmed_at,source,confirmed_grams");
  // 0 g marks an item used up; null still counts as on hand.
  return rows.filter((r) => pantryAmountCounts(r.confirmed_grams) && pantryActiveOn({ confirmedAt: r.confirmed_at }, day.date, day.zone))
    .map((r) => ({ name: r.name, source: r.source === "photo" ? "pantry_photo" as const : "pantry" as const }));
}
async function readLines(client: SupabaseClient, userId: string, date: string): Promise<OnHandEntry[]> {
  const { periods, lines, windows } = await readActivePeriodLines(client, userId, date, date);
  const byId = new Map(periods.map((r) => [r.id, { startDate: r.start_date, endDate: r.end_date }]));
  const checkedWindows = new Set(windows.map((r) => r.line_id));
  return lines.filter((l) => {
    const period = byId.get(l.period_id);
    return period !== undefined && lineActiveOn({ checked: l.checked === true, origin: l.origin }, period, date, checkedWindows.has(l.id));
  }).map((l) => ({ name: l.name, source: "list" as const }));
}
