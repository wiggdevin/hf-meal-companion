import { massOf } from "@/lib/log/mass";
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";
import { ODBL_NOTICE } from "@/lib/export/csv";
import { isNutrientCode, NUTRIENT_UNITS, type NutrientCode } from "@/lib/nutrients/codes";
import { snapshotValue, type Snapshot } from "@/lib/nutrients/snapshot";
import { itemEnergy, type EnergySourceMix } from "@/lib/nutrients/energy";
import { microCoverage, type NutrientTotal } from "@/lib/nutrients/totals";
import { dayTypeFor } from "@/lib/plan";
import { addIsoDays } from "@/lib/server/account-day";
import { readDailyEnergy, type DayEnergy } from "@/lib/server/day-energy";
import { decodeIdCursor, decodeTextCursor, encodeTextCursor, isIsoInstant, isLocalDate, isUuid, loadDayTypeOverrides,
  loadTargetProfiles, profileForDate } from "@/lib/server/export-targets";
import { fetchAllChunked, fetchAllRows, fetchUpTo } from "@/lib/server/paged-read";
import { fetchActiveRevisions, readFoodRefsChunked, readUserSettings, rowValues, sortBySeq } from "@/lib/server/query-helpers";
import { targetsFromProfile } from "@/lib/server/targets";
import { streamWater, WATER_COLUMNS, waterRowValues } from "@/lib/server/export-water";
import type { WaterExportRow } from "@/lib/server/export-water";
import { settingsProfileFromRow, type UserSettingsProfileRow } from "@/lib/sync/user-settings";
import type { TargetProfile } from "@/lib/api-types";
import type { DayType, Settings } from "@/lib/types";
import { recipeNutritionStatus } from "@/lib/recipes/nutrients";
import { entryDaysInWindow, judgePartialItems, type EntryDay } from "@/lib/server/log-recipe-coverage";
import { readByDateChunks } from "@/lib/server/date-chunks";

export { decodeTextCursor, encodeTextCursor, streamWater, WATER_COLUMNS, waterRowValues };
export type { WaterExportRow };
export type Nutr = { energy_kcal: number | null; protein_g: number | null; carbohydrate_g: number | null; fat_g: number | null; fiber_g: number | null };
export type MealExportRow = Nutr & {
  energy_kcal_source: EnergySourceMix; local_date: string; eaten_at: string; tz: string; slot: string; entry_id: string;
  item_seq: number; food_name: string; brand: string | null; source: string; source_version: string;
  food_revision_id: number | null; qty: number; unit: string; grams: number | null; note: string | null;
  nutrition_partial: "true" | "false";
};
export type ProgressExportRow = Nutr & {
  energy_kcal_source: EnergySourceMix; local_date: string; day_type: DayType; target_revision: number | null;
  kcal_target: number | null; micro_coverage_pct: number; items_logged: number; partial_recipe_items: number;
};
export type ExportJson<T> = { rows: T[]; next_cursor: string | null; notices: string[] };
export type ExportCursor = { local_date: string; eaten_at: string; id: string };
export type ExportOpts = { from?: string; to?: string; limit: number; cursor?: string };
export type RecipeExportRow = Nutr & {
  recipe_id: string; name: string; revision_rev: number; created_at: string; servings: number; seq: number;
  food_ref_id: string; description: string; grams: number; nutrition_coverage: number; nutrition_complete: boolean;
};
export type FavoriteExportRow = { kind: string; id: string; name: string; sort: number; added_at: string };
export type TotalRow = { local_date: string; nutrient_code: string; amount: number | null; items_with_value: number; items_total: number; coverage: number };
type ExportNutrientTotal = Omit<NutrientTotal, "amount"> & { amount: number | null };
export type ProgressGrouping = { byDate: Map<string, Map<NutrientCode, ExportNutrientTotal>>; itemsByDate: Map<string, number>; truncated: boolean };

export const MEAL_COLUMNS = ["local_date", "eaten_at", "tz", "slot", "entry_id", "item_seq", "food_name", "brand", "source", "source_version", "food_revision_id", "qty", "unit", "grams", "energy_kcal", "energy_kcal_source", "protein_g", "carbohydrate_g", "fat_g", "fiber_g", "note", "nutrition_partial"];
export const PROGRESS_COLUMNS = ["local_date", "day_type", "target_revision", "kcal_target", "energy_kcal", "energy_kcal_source", "protein_g", "carbohydrate_g", "fat_g", "fiber_g", "micro_coverage_pct", "items_logged", "partial_recipe_items"];
export const RECIPE_COLUMNS = ["recipe_id", "name", "revision_rev", "created_at", "servings", "seq", "food_ref_id", "description", "grams", "energy_kcal", "protein_g", "carbohydrate_g", "fat_g", "fiber_g", "nutrition_coverage", "nutrition_complete"];
export const FAVORITE_COLUMNS = ["kind", "id", "name", "sort", "added_at"];
export const mealRowValues = (row: MealExportRow) => rowValues(MEAL_COLUMNS, row);
export const progressRowValues = (row: ProgressExportRow) => rowValues(PROGRESS_COLUMNS, row);
export const recipeRowValues = (row: RecipeExportRow) => rowValues(RECIPE_COLUMNS, { ...row, nutrition_complete: String(row.nutrition_complete) });
export const favoriteRowValues = (row: FavoriteExportRow) => rowValues(FAVORITE_COLUMNS, row);
export const encodeCursor = (cursor: ExportCursor): string => encodeTextCursor(JSON.stringify(cursor));

export function decodeCursor(raw: string): ExportCursor {
  let c: Partial<ExportCursor>;
  try { c = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as Partial<ExportCursor>; }
  catch { throw new HttpError(422, "bad_request", "malformed cursor"); }
  if (typeof c?.local_date !== "string" || typeof c?.eaten_at !== "string" || typeof c?.id !== "string"
    || !isLocalDate(c.local_date) || (c.eaten_at !== "" && !isIsoInstant(c.eaten_at)) || (c.id !== "" && !isUuid(c.id))) {
    throw new HttpError(422, "bad_request", "malformed cursor");
  }
  return { local_date: c.local_date, eaten_at: c.eaten_at, id: c.id };
}

const amount = (snapshot: Snapshot, code: NutrientCode) => snapshotValue(snapshot, code)?.amount ?? null;
function provenance(snapshot: Snapshot) {
  for (const key of Object.keys(snapshot)) {
    const value = isNutrientCode(key) ? snapshotValue(snapshot, key) : null;
    if (value) return { source: value.source, source_version: value.source_version };
  }
  return { source: "", source_version: "" };
}

export async function loadRefMeta(client: SupabaseClient, refIds: string[], withSource: boolean) {
  type RefRow = { id: string; catalog_food_id: number | null; user_foods?: { name: string; brand?: string | null } | null };
  const out = new Map<string, { name: string; brand: string | null; source: string }>();
  if (!refIds.length) return out;
  const refs = await readFoodRefsChunked<RefRow>(client, refIds, `id, catalog_food_id, user_food_id, user_foods(${withSource ? "name" : "name, brand"})`);
  const catalogIds = [...new Set(refs.flatMap((r) => (r.catalog_food_id == null ? [] : [r.catalog_food_id])))];
  const [revs, foods] = await Promise.all([
    fetchActiveRevisions<{ catalog_food_id: number; description: string; brand: string | null }>(client, catalogIds, "id, catalog_food_id, description, brand"),
    withSource ? fetchAllChunked<number, { id: number; source: string }>(catalogIds, (batch, from, to) =>
      client.from("catalog_foods").select("id, source").in("id", batch).order("id", { ascending: true }).range(from, to)) : [],
  ]);
  const sources = new Map(foods.map((f) => [f.id, f.source]));
  const byCat = new Map(revs.map((r) => [r.catalog_food_id, { description: r.description, brand: r.brand ?? null }]));
  for (const ref of refs) {
    const cat = ref.catalog_food_id == null ? undefined : byCat.get(ref.catalog_food_id);
    out.set(ref.id, { name: ref.user_foods?.name ?? cat?.description ?? "(unknown food)", brand: ref.user_foods?.brand ?? cat?.brand ?? null,
      source: ref.user_foods ? "user" : (ref.catalog_food_id == null ? "" : sources.get(ref.catalog_food_id) ?? "") });
  }
  return out;
}

export async function streamMeals(client: SupabaseClient, userId: string, opts: ExportOpts): Promise<ExportJson<MealExportRow>> {
  const cursor = opts.cursor ? decodeCursor(opts.cursor) : null;
  if (cursor && (cursor.eaten_at === "" || cursor.id === "")) throw new HttpError(422, "bad_request", "malformed cursor");
  type EntryRow = { id: string; local_date: string; eaten_at: string; tz: string; slot: string; note: string | null;
    log_items: { seq: number; qty: number; unit: string; grams: number | null; food_ref_id: string; food_revision_id: number | null; snapshot: Snapshot; nutrition_partial?: boolean | null }[] };
  const entries = await fetchUpTo<EntryRow>(opts.limit + 1, async (after, size) => {
    let q = client.from("log_entries")
      .select("id, local_date, eaten_at, tz, slot, note, log_items(seq, qty, unit, grams, food_ref_id, food_revision_id, snapshot, nutrition_partial)")
      .eq("user_id", userId).is("deleted_at", null);
    if (opts.from) q = q.gte("local_date", opts.from);
    if (opts.to) q = q.lte("local_date", opts.to);
    const floor = after ?? cursor;
    if (floor) q = q.or(`local_date.gt.${floor.local_date},and(local_date.eq.${floor.local_date},eaten_at.gt.${floor.eaten_at}),and(local_date.eq.${floor.local_date},eaten_at.eq.${floor.eaten_at},id.gt.${floor.id})`);
    const { data, error } = await q.order("local_date", { ascending: true }).order("eaten_at", { ascending: true }).order("id", { ascending: true }).limit(size);
    return { data: data as unknown as EntryRow[] | null, error };
  });
  const hasMore = entries.length > opts.limit;
  const page = entries.slice(0, opts.limit);
  const ordered = page.flatMap((e) => sortBySeq(e.log_items));
  const [meta, judged] = await Promise.all([
    loadRefMeta(client, [...new Set(ordered.map((i) => i.food_ref_id))], false),
    judgePartialItems(client, ordered, { onError: "throw", userId }),
  ]);
  const partial = new Set(ordered.filter((_, i) => judged[i] !== null));
  const rows: MealExportRow[] = [];
  const notices = new Set<string>();
  for (const entry of page) {
    for (const item of sortBySeq(entry.log_items)) {
      const snapshot = (item.snapshot ?? {}) as Snapshot;
      const { source, source_version } = provenance(snapshot);
      if (source === "off") notices.add(ODBL_NOTICE);
      const info = meta.get(item.food_ref_id);
      const energy = itemEnergy(snapshot);
      rows.push({
        local_date: entry.local_date, eaten_at: entry.eaten_at, tz: entry.tz, slot: entry.slot, entry_id: entry.id,
        item_seq: item.seq, food_name: info?.name ?? "(unknown food)", brand: info?.brand ?? null,
        source, source_version, food_revision_id: item.food_revision_id, qty: Number(item.qty), unit: item.unit,
        grams: massOf(item.grams), energy_kcal: energy?.kcal ?? null, energy_kcal_source: energy?.source ?? null,
        protein_g: amount(snapshot, "protein"), carbohydrate_g: amount(snapshot, "carbohydrate"),
        fat_g: amount(snapshot, "fat_total"), fiber_g: amount(snapshot, "fiber_total"),
        note: entry.note, nutrition_partial: partial.has(item) ? "true" : "false",
      });
    }
  }
  const last = page.at(-1);
  return { rows, notices: [...notices], next_cursor: hasMore && last ? encodeCursor({ local_date: last.local_date, eaten_at: last.eaten_at, id: last.id }) : null };
}
export function targetFor(localDate: string, settings: Settings, override: DayType | undefined, profile: TargetProfile | null = null) {
  const selected = profile ? targetsFromProfile(profile) : null;
  const eff = selected?.revision ? { ...settings, trainingWeekdays: selected.revision.inputs.trainingWeekdays } : settings;
  const day_type = dayTypeFor(localDate, override, eff);
  return { day_type, targets: selected?.resolved[day_type === "rest" ? "rest" : "training"] ?? null, target_revision: profile?.rev ?? null };
}
export function groupTotalsByDate(rows: TotalRow[], cap: number): ProgressGrouping {
  const byDate = new Map<string, Map<NutrientCode, ExportNutrientTotal>>();
  const itemsByDate = new Map<string, number>();
  for (const row of rows) {
    itemsByDate.set(row.local_date, row.items_total);
    if (!isNutrientCode(row.nutrient_code)) continue;
    const code = row.nutrient_code;
    const day = byDate.get(row.local_date) ?? new Map<NutrientCode, ExportNutrientTotal>();
    day.set(code, { code, amount: row.amount == null ? null : Number(row.amount), unit: NUTRIENT_UNITS[code],
      itemsWithValue: row.items_with_value, itemsTotal: row.items_total, coverage: Number(row.coverage) });
    byDate.set(row.local_date, day);
  }
  const truncated = rows.length > cap;
  if (truncated) {
    const last = [...byDate.keys()].sort().at(-1);
    if (last !== undefined) { byDate.delete(last); itemsByDate.delete(last); }
  }
  return { byDate, itemsByDate, truncated };
}
async function loggedEdge(client: SupabaseClient, userId: string, ascending: boolean) {
  const { data, error } = await client.from("log_entries").select("local_date")
    .eq("user_id", userId).is("deleted_at", null).order("local_date", { ascending }).limit(1);
  if (error) throw error;
  return (data?.[0] as { local_date?: string } | undefined)?.local_date;
}

export async function streamProgress(client: SupabaseClient, userId: string, opts: ExportOpts): Promise<ExportJson<ProgressExportRow>> {
  const from = opts.cursor ? addIsoDays(decodeCursor(opts.cursor).local_date, 1) : opts.from ?? await loggedEdge(client, userId, true);
  const to = opts.to ?? await loggedEdge(client, userId, false);
  const found = new Set<string>();
  if (from && to && from <= to) {
    for (let start = from; start <= to && found.size <= opts.limit; start = addIsoDays(start, 31)) {
      const end = addIsoDays(start, 30) < to ? addIsoDays(start, 30) : to;
      for (const r of await readByDateChunks<{ local_date: string }>(start, end, async (a, z) => {
        const { data, error } = await client.from("log_entries").select("local_date")
          .eq("user_id", userId).is("deleted_at", null).gte("local_date", a).lte("local_date", z).order("local_date", { ascending: true });
        if (error) throw error;
        return (data ?? []) as { local_date: string }[];
      })) found.add(r.local_date);
    }
  }
  const sorted = [...found].sort(); const page = sorted.slice(0, opts.limit); const hasMore = sorted.length > opts.limit;
  const [totalRows, logged] = !page.length ? [[] as TotalRow[], { days: new Map<string, EntryDay>() }] : await Promise.all([
    readByDateChunks<TotalRow>(page[0], page.at(-1)!, async (a, z) => {
      const { data, error } = await client.from("daily_totals")
        .select("local_date, nutrient_code, amount, items_with_value, items_total, coverage")
        .eq("user_id", userId).gte("local_date", a).lte("local_date", z).order("local_date", { ascending: true });
      if (error) throw error;
      return (data ?? []) as TotalRow[];
    }, 31),
    entryDaysInWindow(client, userId, page[0], page.at(-1)!, "throw"),
  ]);
  const { byDate, itemsByDate } = groupTotalsByDate(totalRows, Number.POSITIVE_INFINITY);
  const [rawSettings, overrideByDate, targetProfiles, energyByDate] = await Promise.all([
    readUserSettings<Record<string, unknown>>(client, userId,
      "training_kcal, rest_kcal, protein_g, protein_locked, slot_times, shift_minutes, changed_at, height_cm, birth_year, sex, body_fat_pct, weight_kg, activity_level, goal, training_weekdays, diet_prefs, onboarded_at"),
    loadDayTypeOverrides(client, userId, page), loadTargetProfiles(client, userId, page.at(-1)),
    !page.length ? new Map<string, DayEnergy>() : readDailyEnergy(client, userId, page[0], page.at(-1)!),
  ]);
  const settings: Settings = {
    trainingKcal: (rawSettings?.training_kcal as number | null) ?? null, restKcal: (rawSettings?.rest_kcal as number | null) ?? null,
    proteinG: (rawSettings?.protein_g as number | null) ?? null, proteinLocked: (rawSettings?.protein_locked as boolean | null) ?? true,
    slotTimes: (rawSettings?.slot_times ?? {}) as Settings["slotTimes"], shiftMinutes: (rawSettings?.shift_minutes as number | null) ?? 0,
    changedAt: (rawSettings?.changed_at as string | null) ?? null,
    ...settingsProfileFromRow((rawSettings ?? {}) as UserSettingsProfileRow),
  };
  const rows: ProgressExportRow[] = page.map((local_date) => {
    const totals = byDate.get(local_date) ?? new Map<NutrientCode, ExportNutrientTotal>();
    const { day_type, targets, target_revision } = targetFor(local_date, settings, overrideByDate.get(local_date), profileForDate(targetProfiles, local_date));
    const energy = energyByDate.get(local_date);
    return {
      local_date, day_type, target_revision, kcal_target: targets?.kcal ?? null,
      energy_kcal: energy?.kcal ?? null, energy_kcal_source: energy?.source ?? null,
      protein_g: totals.get("protein")?.amount ?? null, carbohydrate_g: totals.get("carbohydrate")?.amount ?? null,
      fat_g: totals.get("fat_total")?.amount ?? null, fiber_g: totals.get("fiber_total")?.amount ?? null,
      micro_coverage_pct: microCoverage(totals).pct,
      items_logged: itemsByDate.get(local_date) ?? logged.days.get(local_date)?.items ?? 0,
      partial_recipe_items: logged.days.get(local_date)?.partial ?? 0,
    };
  });
  const last = page.at(-1);
  return { rows, notices: [], next_cursor: hasMore && last ? encodeCursor({ local_date: last, eaten_at: "", id: "" }) : null };
}

export async function streamRecipes(client: SupabaseClient, userId: string, opts: ExportOpts): Promise<ExportJson<RecipeExportRow>> {
  const cursor = opts.cursor ? decodeIdCursor(opts.cursor) : undefined;
  type Recipe = { id: string; name: string; servings: number;
    recipe_revisions: { rev: number; created_at: string; nutrients_per_serving: Record<string, number | null>;
      recipe_items: { seq: number; grams: number; food_ref_id: string }[] }[] };
  const all = await fetchUpTo<Recipe>(opts.limit + 1, async (after, size) => {
    let q = client.from("recipes")
      .select("id, name, servings, recipe_revisions(id, rev, created_at, nutrients_per_serving, recipe_items(seq, grams, food_ref_id))")
      .eq("user_id", userId).is("deleted_at", null);
    const floor = after?.id ?? cursor;
    if (floor) q = q.gt("id", floor);
    const { data, error } = await q.order("id", { ascending: true }).limit(size);
    return { data: data as unknown as Recipe[] | null, error };
  });
  const page = all.slice(0, opts.limit);
  const meta = await loadRefMeta(client, [...new Set(page.flatMap((r) => r.recipe_revisions.flatMap((v) => v.recipe_items.map((i) => i.food_ref_id))))], true);
  const rows: RecipeExportRow[] = [];
  const notices = new Set<string>();
  for (const recipe of page) {
    for (const rev of [...recipe.recipe_revisions].sort((a, b) => a.rev - b.rev)) {
      const n = rev.nutrients_per_serving ?? {};
      const status = recipeNutritionStatus(n);
      for (const item of sortBySeq(rev.recipe_items)) {
        const info = meta.get(item.food_ref_id);
        if (info?.source === "off") notices.add(ODBL_NOTICE);
        rows.push({
          recipe_id: recipe.id, name: recipe.name, revision_rev: rev.rev, created_at: rev.created_at,
          servings: Number(recipe.servings), seq: item.seq, food_ref_id: item.food_ref_id,
          description: info?.name ?? "(unknown food)", grams: Number(item.grams),
          energy_kcal: n.energy_kcal ?? null, protein_g: n.protein ?? null, carbohydrate_g: n.carbohydrate ?? null,
          fat_g: n.fat_total ?? null, fiber_g: n.fiber_total ?? null,
          nutrition_coverage: status.coverage, nutrition_complete: status.nutritionComplete,
        });
      }
    }
  }
  const last = page.at(-1);
  return { rows, notices: [...notices], next_cursor: all.length > opts.limit && last ? encodeTextCursor(last.id) : null };
}

export async function streamFavorites(client: SupabaseClient, userId: string, opts: ExportOpts): Promise<ExportJson<FavoriteExportRow>> {
  type Fav = { sort: number; created_at: string };
  const [foods, recipes, meals] = await Promise.all([
    fetchAllRows<Fav & { food_ref_id: string }>((from, to) => client.from("favorites_foods")
      .select("food_ref_id, sort, created_at").eq("user_id", userId).is("deleted_at", null).order("food_ref_id", { ascending: true }).range(from, to)),
    fetchAllRows<Fav & { recipe_id: string; recipes?: { name: string } | null }>((from, to) =>
      client.from("favorites_recipes").select("recipe_id, sort, created_at, recipes!inner(name)")
        .eq("user_id", userId).is("deleted_at", null).is("recipes.deleted_at", null).order("recipe_id", { ascending: true }).range(from, to)
        .then((r) => ({ data: r.data as unknown as (Fav & { recipe_id: string; recipes?: { name: string } | null })[] | null, error: r.error }))),
    fetchAllRows<Fav & { id: string; name: string }>((from, to) => client.from("favorites_meals")
      .select("id, name, sort, created_at").eq("user_id", userId).is("deleted_at", null).order("id", { ascending: true }).range(from, to)),
  ]);
  const meta = await loadRefMeta(client, foods.map((f) => f.food_ref_id), true);
  const notices = new Set<string>();
  const all: FavoriteExportRow[] = [
    ...foods.map((f) => { const info = meta.get(f.food_ref_id); if (info?.source === "off") notices.add(ODBL_NOTICE);
      return { kind: "food", id: f.food_ref_id, name: info?.name ?? "(unknown food)", sort: Number(f.sort), added_at: f.created_at }; }),
    ...recipes.map((r) => ({ kind: "recipe", id: r.recipe_id, name: r.recipes?.name ?? "(recipe)", sort: Number(r.sort), added_at: r.created_at })),
    ...meals.map((m) => ({ kind: "meal", id: m.id, name: m.name, sort: Number(m.sort), added_at: m.created_at })),
  ].sort((a, b) => `${a.kind}:${a.id}`.localeCompare(`${b.kind}:${b.id}`));
  const after = opts.cursor ? decodeTextCursor(opts.cursor) : "";
  const remaining = all.filter((row) => `${row.kind}:${row.id}` > after);
  const rows = remaining.slice(0, opts.limit);
  const last = rows.at(-1);
  return { rows, notices: [...notices], next_cursor: remaining.length > opts.limit && last ? encodeTextCursor(`${last.kind}:${last.id}`) : null };
}
