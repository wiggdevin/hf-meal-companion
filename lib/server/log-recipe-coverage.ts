/** Identifies logged recipe items with partial nutrition; recorded nutrition_partial wins over current revision. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { massOf } from "@/lib/log/mass";
import { recipeNutritionStatus } from "@/lib/recipes/nutrients";
import { readByDateChunks } from "@/lib/server/date-chunks";
import { queryRows } from "@/lib/server/log-shared";
import { chunk } from "@/lib/server/paged-read";

export type PartialSource = "recorded" | "derived" | "unchecked";
export type JudgedItem = { food_ref_id: string; nutrition_partial?: boolean | null };
export type PartialNutritionMark = { path: string; item_id: string | null; seq: number | null; food_ref_id: string; coverage: number | null; source: PartialSource };
export type EntryDay = { items: number; partial: number; unchecked: boolean; unmeasured: boolean };
export const ID_BATCH = 200;
type RevisionRow = { rev: number; nutrients_per_serving: Record<string, unknown> | null };
const bound = <Q>(query: Q, signal?: AbortSignal): Q =>
  signal && typeof (query as { abortSignal?: unknown }).abortSignal === "function" ? (query as Q & { abortSignal: (s: AbortSignal) => Q }).abortSignal(signal) : query;
/** Partial-read error carrying known recipe-twin refs (null when even food_refs could not be read). */
export class RecipeCoverageReadError extends Error {
  constructor(readonly cause: unknown, readonly userFoodRefs: ReadonlySet<string> | null) { super("recipe coverage unreadable"); }
}
async function readBatched<K, R>(ids: readonly K[], signal: AbortSignal | undefined, knownOnError: ReadonlySet<string> | null, run: (batch: K[]) => Promise<R[]>) {
  try {
    const out: R[] = [];
    for (const batch of chunk(ids, ID_BATCH)) { signal?.throwIfAborted(); out.push(...await run(batch)); }
    return out;
  } catch (error) { if (signal?.aborted) throw signal.reason; throw new RecipeCoverageReadError(error, knownOnError); }
}
/** Map food_ref_id -> coverage for refs resolving to a partly measured recipe at its current revision. */
export async function partialRecipeCoverageByRef(
  client: SupabaseClient, refIds: readonly string[], userId?: string, signal?: AbortSignal,
): Promise<Map<string, number>> {
  const unique = [...new Set(refIds)];
  if (!unique.length) return new Map();
  const refRows = await readBatched(unique, signal, null, (batch) =>
    queryRows<{ id: string; user_food_id: string | null; user_foods?: { kind?: string } | null }>(
      bound(client.from("food_refs").select("id, user_food_id, user_foods(kind)").in("id", batch), signal)));
  // Only recipe twins (or unread kind) can be partial recipes; custom/label foods are never marked.
  const userFoodByRef = new Map(refRows
    .filter((r) => r.user_food_id && (r.user_foods?.kind === undefined || r.user_foods.kind === "recipe"))
    .map((r) => [r.id, r.user_food_id as string]));
  const userFoodIds = [...new Set(userFoodByRef.values())];
  if (!userFoodIds.length) return new Map();
  const recipeRows = await readBatched(userFoodIds, signal, new Set(userFoodByRef.keys()), (batch) => {
    const query = client.from("recipes").select("id, rev, recipe_revisions(rev, nutrients_per_serving)").in("id", batch);
    return queryRows<{ id: string; rev: number; recipe_revisions: RevisionRow[] | null }>(bound(userId ? query.eq("user_id", userId) : query, signal));
  });
  const coverageByRecipe = new Map<string, number>();
  for (const row of recipeRows) {
    const status = recipeNutritionStatus((row.recipe_revisions ?? []).find((r) => r.rev === row.rev)?.nutrients_per_serving);
    if (!status.nutritionComplete) coverageByRecipe.set(row.id, status.coverage);
  }
  const out = new Map<string, number>();
  for (const [refId, userFoodId] of userFoodByRef) if (coverageByRecipe.has(userFoodId)) out.set(refId, coverageByRecipe.get(userFoodId)!);
  return out;
}
/** Judge each item: recorded flag wins, else current revision; onError "mark" reports food_refs failures entry-level. */
export async function judgePartialItems(
  client: SupabaseClient, items: readonly JudgedItem[],
  opts: { onError: "mark" | "throw"; userId?: string; onUnchecked?: () => void; signal?: AbortSignal },
): Promise<({ source: PartialSource; coverage: number | null } | null)[]> {
  const unrecorded = items.filter((i) => typeof i.nutrition_partial !== "boolean");
  let byRef = new Map<string, number>();
  let uncheckedTwins: ReadonlySet<string> | null = null;
  if (unrecorded.length) {
    try { byRef = await partialRecipeCoverageByRef(client, unrecorded.map((i) => i.food_ref_id), opts.userId, opts.signal); }
    catch (error) {
      if (opts.signal?.aborted) throw opts.signal.reason;
      if (opts.onError === "throw") throw error instanceof RecipeCoverageReadError ? error.cause : error;
      const known = error instanceof RecipeCoverageReadError ? error.userFoodRefs : null;
      console.error(known === null ? "[recipe-coverage] food refs unreadable; nutrition reported as unchecked"
        : "[recipe-coverage] recipes unreadable; recipe servings marked unchecked", { error });
      if (known === null) opts.onUnchecked?.();
      uncheckedTwins = known ?? new Set();
    }
  }
  return items.map((item) => {
    if (item.nutrition_partial === true) return { source: "recorded", coverage: null };
    if (item.nutrition_partial === false) return null;
    if (uncheckedTwins !== null) return uncheckedTwins.has(item.food_ref_id) ? { source: "unchecked", coverage: null } : null;
    const coverage = byRef.get(item.food_ref_id);
    return coverage === undefined ? null : { source: "derived", coverage };
  });
}
export async function partialRecipeItems(
  client: SupabaseClient, items: readonly (JudgedItem & { id?: string; seq?: number })[], userId?: string,
): Promise<{ marks: PartialNutritionMark[]; unchecked: boolean }> {
  let unchecked = false;
  const judged = await judgePartialItems(client, items, { onError: "mark", userId, onUnchecked: () => { unchecked = true; } });
  return { unchecked, marks: items.flatMap((item, index) => judged[index] === null ? [] : [{
    path: `items.${index}`, item_id: item.id ?? null, seq: item.seq ?? null,
    food_ref_id: item.food_ref_id, coverage: judged[index]!.coverage, source: judged[index]!.source }]) };
}
/** Logged days in [fromDate, toDate] read in 31-day windows to avoid row-cap truncation. */
export async function entryDaysInWindow(
  client: SupabaseClient, userId: string, fromDate: string, toDate: string, onError: "mark" | "throw" = "throw",
): Promise<{ days: Map<string, EntryDay>; unchecked: boolean }> {
  type EntryRow = { local_date: string; id: string; log_items: (JudgedItem & { grams?: unknown })[] | null };
  const entries = await readByDateChunks<EntryRow>(fromDate, toDate, (from, to) =>
    queryRows<EntryRow>(client.from("log_entries").select("id, local_date, log_items(food_ref_id, nutrition_partial, grams)")
      .eq("user_id", userId).is("deleted_at", null).gte("local_date", from).lte("local_date", to)
      .order("local_date", { ascending: true }).order("id", { ascending: true })), 31);
  const items = entries.flatMap((e) => (e.log_items ?? []).map((item) => ({ ...item, local_date: e.local_date })));
  let unchecked = false;
  const judged = await judgePartialItems(client, items, { onError, userId, onUnchecked: () => { unchecked = true; } });
  const days = new Map<string, EntryDay>();
  for (const entry of entries) {
    const day = days.get(entry.local_date) ?? { items: 0, partial: 0, unchecked: false, unmeasured: false };
    if (!entry.log_items?.length) day.unmeasured = true;
    days.set(entry.local_date, day);
  }
  items.forEach((item, index) => {
    const day = days.get(item.local_date)!;
    day.items += 1;
    if (judged[index]) day.partial += 1;
    if (massOf(item.grams) === null) day.unmeasured = true;
    if (unchecked && typeof item.nutrition_partial !== "boolean") day.unchecked = true; // Only days with unjudged items.
  });
  return { days, unchecked };
}
export const partialRecipeItemsByDate = async (client: SupabaseClient, userId: string, fromDate: string, toDate: string) =>
  new Map([...(await entryDaysInWindow(client, userId, fromDate, toDate, "throw")).days]
    .filter(([, day]) => day.partial > 0).map(([date, day]) => [date, day.partial]));
export const dayTotalsCaveats = (day: EntryDay | undefined): Record<string, unknown> => ({
  ...(day && day.partial > 0 ? { energy_is_lower_bound: true, partial_recipe_items: day.partial } : {}),
  ...(day?.unchecked ? { nutrition_unchecked: true } : {}),
});
