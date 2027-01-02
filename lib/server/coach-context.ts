/** Read-only day/list/recipe context injected into every coach turn as fenced data. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { readDietFlags } from "@/lib/profile/stored-diet-flags";
import { renderDataBlock } from "@/lib/coach/envelope";
import { estimateTokens } from "@/lib/coach/tokens";
import type { Intent } from "@/lib/coach/intent";
import type { ActivityContextV1 } from "@/lib/activity/summary";
import type { ShownDay } from "@/lib/coach/shown-day";
import { buildDayContext, clockIn, foodNamesFor, unseenPlates, UNSEEN_PLATES, withShownDay, type DayContext } from "@/lib/server/day-context";
import { latestEstimate } from "@/lib/server/expenditure";
import { mergedDays } from "@/lib/server/health-daily";
import { classifyWholeFood } from "@/lib/policy/whole-foods";
import { recipeNutritionStatus } from "@/lib/recipes/nutrients";
import { fetchAllRows } from "@/lib/server/paged-read";

export const CONTEXT_TOKEN_CAP = 2_500;
export const LIST_LIMIT = 40;
export const RECIPE_LIMIT = 15;
export const RECIPE_LOOKUP_LIMIT = 40, RECIPE_NAME_LIMIT = 400;
export const FOOD_PREF_MAX_PAGES = 10;
const FOOD_PREF_PAGE_SIZE = 200;
const PROTEIN_CLASSES = new Set(["fish", "shellfish", "poultry", "red meat", "egg", "soy", "legume"]);
const PROFILE_QUESTION_WORDS = /\b(?:weigh|weight|target|targets|calorie|calories|kcal|macro|macros)\b/i;

export type FoodLists = {
  eats: string[]; avoid: string[]; eatsMore: number; avoidMore: number; allNames?: string[]; allNamesComplete?: boolean; /** False when a name on the Favored list could not be read. */ favoredComplete?: boolean;
  /** Every name on the Avoid list, or null when one of them could not be read. */
  allAvoided?: string[] | null;
};
export type RecipeSummary = {
  name: string; servings: number;
  perServing: { kcal: number | null; protein: number | null; carbs: number | null; fat: number | null };
  nutritionComplete: boolean; coverage: number; items: string[];
};
export type CoachActivity = {
  stepsToday: number | null; deviceActiveKcalToday: number | null;
  currentStepsAvg: number | null; currentDays: number | null;
  baselineStepsAvg: number | null; baselineDays: number | null;
  activeKcal7dAvg: number | null; activeKcalDays: number | null;
  band: ActivityContextV1["band"] | null; smoothing: ActivityContextV1["smoothing"] | null;
};
import {coachRoutine} from "./coach-routine";
import type {RoutineSharing} from "@/lib/coach/types";
export type CoachContext = {
  routine?: Awaited<ReturnType<typeof coachRoutine>>;
  now: string; tz: string; date: string; day: DayContext; lists: FoodLists;
  recipes: RecipeSummary[]; recipesMore: number; profile?: string | null; activity?: CoachActivity;
  platesUnseen?: true;
};
export type CoachContextIntent = { intent: Intent | null; message: string };
type ProfileRow = { weight_kg: number | string | null; activity_level: string | null; goal: string | null; diet_prefs: { flags?: unknown } | null };

const humanize = (v: string) => v.replaceAll("_", " ");
const macroLine = (m: { kcal: number; protein: number; carbs: number; fat: number }) => `${m.kcal} kcal ${m.protein}P ${m.carbs}C ${m.fat}F`;
const sortedNames = <T extends { food_ref_id: string }>(rows: T[], names: Map<string, string>, pred: (r: T) => boolean) =>
  [...new Set(rows.filter(pred).map((r) => names.get(r.food_ref_id)).filter((n): n is string => !!n))].sort();

export function profileLine(row: ProfileRow | null): string | null {
  if (!row) return null;
  const parts: string[] = [];
  const weight = row.weight_kg === null ? null : Number(row.weight_kg);
  if (weight !== null && Number.isFinite(weight)) parts.push(`${weight} kg`);
  if (row.activity_level) parts.push(`${humanize(row.activity_level)} activity`);
  if (row.goal) parts.push(`goal ${humanize(row.goal)}`);
  const flags = Array.isArray(row.diet_prefs?.flags)
    ? row.diet_prefs.flags.filter((f): f is string => typeof f === "string" && f.length > 0).map(humanize) : [];
  const said = [flags.length ? `prefers: ${flags.join(", ")}` : "", readDietFlags(row.diet_prefs).readable ? ""
    : "some diet choices could not be read, so do not assume there are no others"].filter(Boolean).join("; ");
  if (!parts.length && !said) return null;
  return `Profile: ${[parts.join(", "), said].filter(Boolean).join("; ")}`;
}

export const needsProfileContext = (value: CoachContextIntent): boolean =>
  value.intent === "update_profile" || value.intent === "set_targets" || value.intent === "log_weight"
  || (value.intent === "question" && PROFILE_QUESTION_WORDS.test(value.message));

async function activityContext(admin: SupabaseClient, userId: string, date: string): Promise<CoachActivity> {
  const [estimate, days] = await Promise.all([latestEstimate(admin, userId), mergedDays(admin, userId, date, date)]);
  const trend = estimate.activityContext, today = days.find((d) => d.local_date === date);
  return {
    stepsToday: today?.steps ?? null, deviceActiveKcalToday: today?.active_kcal ?? null,
    currentStepsAvg: trend?.currentStepsAvg ?? null, currentDays: trend?.currentDays ?? null,
    baselineStepsAvg: trend?.baselineStepsAvg ?? null, baselineDays: trend?.baselineDays ?? null,
    activeKcal7dAvg: trend?.activeKcal7dAvg ?? null, activeKcalDays: trend?.activeKcalDays ?? null,
    band: trend?.band ?? null, smoothing: trend?.smoothing ?? null,
  };
}

export async function foodLists(client: SupabaseClient, userId: string): Promise<FoodLists> {
  type Pref = { food_ref_id: string; status: "eats" | "avoid" };
  const rows: Pref[] = [], names = new Map<string, string>();
  let complete = true, avoidComplete = true, favoredComplete = true, after: string | null = null;
  for (let pageNo = 0; ; pageNo += 1) {
    if (pageNo >= FOOD_PREF_MAX_PAGES) { complete = avoidComplete = favoredComplete = false; break; }
    let query = client.from("user_food_prefs").select("food_ref_id, status").eq("user_id", userId)
      .order("food_ref_id", { ascending: true }).limit(FOOD_PREF_PAGE_SIZE);
    if (after) query = query.gt("food_ref_id", after);
    const { data, error } = await query;
    if (error) throw error;
    const page = (data ?? []) as Pref[], live = page.filter((r) => r.status === "eats" || r.status === "avoid");
    rows.push(...live);
    const resolved = await foodNamesFor(client, live.map((r) => r.food_ref_id));
    for (const r of live) {
      const name = resolved.get(r.food_ref_id);
      if (name && name !== "(unknown food)") names.set(r.food_ref_id, name);
      else { complete = false; if (r.status === "avoid") avoidComplete = false; else favoredComplete = false; }
    }
    const last = page.at(-1)?.food_ref_id;
    if (page.length < FOOD_PREF_PAGE_SIZE) break;
    if (!last || (after !== null && last <= after)) { complete = avoidComplete = favoredComplete = false; break; }
    after = last;
  }
  const eats = sortedNames(rows, names, (r) => r.status === "eats");
  const avoid = sortedNames(rows, names, (r) => r.status === "avoid");
  return { eats: eats.slice(0, LIST_LIMIT), avoid: avoid.slice(0, LIST_LIMIT),
    eatsMore: Math.max(0, eats.length - LIST_LIMIT), avoidMore: Math.max(0, avoid.length - LIST_LIMIT),
    allNames: [...eats, ...avoid], allNamesComplete: complete, favoredComplete, allAvoided: avoidComplete ? avoid : null };
}

/** Full uncapped Eats list ordered protein-marked, protein-named, then remaining (so carb/fat rows never vanish). */
export async function eatsForSuggestions(client: SupabaseClient, userId: string): Promise<{ all: string[]; anchors: string[] }> {
  const rows = await fetchAllRows<{ food_ref_id: string; role: string | null }>((from, to) =>
    client.from("user_food_prefs").select("food_ref_id, role").eq("user_id", userId).eq("status", "eats").order("food_ref_id").range(from, to));
  const names = await foodNamesFor(client, [...new Set(rows.map((r) => r.food_ref_id))]);
  const proteinMarked = sortedNames(rows, names, (r) => r.role === "protein");
  const proteinReading = sortedNames(rows, names, (r) => r.role === null)
    .filter((name) => PROTEIN_CLASSES.has(classifyWholeFood({ foodName: name })?.label ?? ""));
  const already = new Set([...proteinMarked, ...proteinReading]);
  const all = sortedNames(rows, names, () => true);
  return { all, anchors: [...proteinMarked, ...proteinReading, ...all.filter((n) => !already.has(n))] };
}

/** Each word of the query, as the person may type it, must be in the recipe's name. */
const plainWords = (text: string) => text.normalize("NFKD").replace(/[\p{M}'’‘`´]/gu, "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const nameFits = (query: string) => { const words = plainWords(query); return (name: string) => { const own = plainWords(name).join(" "); return words.every((w) => own.includes(w)); }; };

export async function recipeSummaries(client: SupabaseClient, userId: string, { query = "", limit = RECIPE_LIMIT }: { query?: string; limit?: number } = {},
): Promise<{ recipes: RecipeSummary[]; more: number; otherNames: string[] }> {
  const { data, error } = await client.from("recipes")
    .select("id, name, servings, rev, recipe_revisions(rev, nutrients_per_serving, recipe_items(seq, grams, food_ref_id))")
    .eq("user_id", userId).is("deleted_at", null).order("name", { ascending: true });
  if (error) throw error;
  const fits = nameFits(query);
  type RevRow = { rev: number; nutrients_per_serving: Record<string, number | null> | null;
    recipe_items: { seq: number; grams: number | string; food_ref_id: string }[] };
  const rows = ((data ?? []) as unknown as { id: string; name: string; servings: number | string; rev: number; recipe_revisions: RevRow[] }[]).filter((row) => fits(row.name));
  const kept = rows.slice(0, limit);
  const names = await foodNamesFor(client, [...new Set(kept.flatMap((r) => (r.recipe_revisions ?? []).flatMap((rev) => rev.recipe_items?.map((i) => i.food_ref_id) ?? [])))]);
  const recipes = kept.map((row) => {
    const exact = (row.recipe_revisions ?? []).find((rev) => rev.rev === row.rev);
    const current = exact ?? (row.recipe_revisions ?? []).sort((a, b) => b.rev - a.rev)[0];
    const per = current?.nutrients_per_serving ?? {}, at = (code: string) => per[code] == null ? null : Number(per[code]);
    return { name: row.name, servings: Number(row.servings),
      perServing: { kcal: at("energy_kcal"), protein: at("protein"), carbs: at("carbohydrate"), fat: at("fat_total") },
      ...recipeNutritionStatus(exact?.nutrients_per_serving),
      items: [...(current?.recipe_items ?? [])].sort((a, b) => a.seq - b.seq).map((i) => names.get(i.food_ref_id) ?? "(unknown food)"),
    } satisfies RecipeSummary;
  });
  return { recipes, more: rows.length - kept.length, otherNames: rows.slice(limit, limit + RECIPE_NAME_LIMIT).map((row) => row.name) };
}
/** What `get_recipes` answers: the first recipes in full, and every other one by name, so none is out of reach. Words that fit no
 *  name ("the BLT recipe", another spelling) give the names, so that the coach never says a saved recipe is not there. */
export async function recipeLookup(client: SupabaseClient, userId: string, query?: string) {
  let { recipes, more, otherNames } = await recipeSummaries(client, userId, { query, limit: RECIPE_LOOKUP_LIMIT });
  const missed = !!query && !recipes.length;
  if (missed) ({ recipes, more, otherNames } = await recipeSummaries(client, userId, { limit: 0 }));
  return { recipes, ...(missed && more ? { note: "No saved name has all of those words. Look for it in other_recipe_names, then ask again with a word of that name." } : {}), ...(more ? { other_recipe_names: otherNames } : {}), ...(more > otherNames.length ? { names_left_out: more - otherNames.length } : {}) };
}

export async function buildCoachContext(
  admin: SupabaseClient, client: SupabaseClient, userId: string, { shown, now, tz, date }: { now: string; tz: string; date: string; shown?: ShownDay },
  classified: CoachContextIntent | Promise<CoachContextIntent> = { intent: null, message: "" },
  share?:RoutineSharing,
): Promise<CoachContext> {
  // Only these three: what else the phone sent stays out of the context.
  const clock = { now, tz, date };
  const [day, lists, recipes, profile, activity,routine] = await Promise.all([
    buildDayContext(admin, userId, clock.date, clock.tz).then((read) => withShownDay(read, shown)), foodLists(client, userId), recipeSummaries(client, userId),
    Promise.resolve(classified).then(async (v) => {
      if (!needsProfileContext(v)) return null;
      const { data, error } = await client.from("user_settings").select("weight_kg, activity_level, goal, diet_prefs").eq("user_id", userId).maybeSingle();
      if (error) throw error;
      return profileLine(data as ProfileRow | null);
    }),
    process.env.COACH_ACTIVITY_CONTEXT_ENABLED === "true" ? activityContext(admin, userId, clock.date) : undefined,
    share ? Promise.resolve(classified).then(v=>coachRoutine(client,userId,date,tz,v.message,share)).catch(()=>undefined) : undefined,
  ]);
  return { ...clock, ...(routine?{routine}:{}), day, ...(unseenPlates(day) ? { platesUnseen: true as const } : {}), lists, recipes: recipes.recipes, recipesMore: recipes.more, profile, ...(activity ? { activity } : {}) };
}

export function renderCoachContext(context: CoachContext): string {
  const more = (n: number, tool: string) => n > 0 ? `and ${n} more — use ${tool}` : undefined;
  const body = (ctx: CoachContext) => ({
    user_clock: { now: clockIn(ctx.now, ctx.tz), local_date: ctx.date, tz: ctx.tz },
    today: {
      day_type: ctx.day.dayType, targets: ctx.day.targets ? macroLine(ctx.day.targets) : null,
      eaten_so_far: `${ctx.day.consumedPartial ? "at least " : ""}${macroLine(ctx.day.consumed)}${ctx.day.nutritionUnchecked ? " (recipe nutrition could not be fully checked)" : ""}`,
      remaining: ctx.day.remaining, ...(ctx.day.consumedPartial ? { remaining_is_upper_bound: true } : {}),
      still_to_eat: ctx.day.targets ? ctx.day.stillToEat : "Targets are not set. Ask the user to finish the profile.",
      slots: ctx.day.slots.map(({ totals: _t, prepAllowed: _p, from_phone: _f, ...slot }) => slot), entries: ctx.day.entries,
      ...(ctx.platesUnseen ? { slots_note: UNSEEN_PLATES } : {}),
      ...(ctx.day.entriesMore ? { entries_not_shown: more(ctx.day.entriesMore, "get_entries") } : {}),
      ...(ctx.activity ? { activity: {
        steps_today: ctx.activity.stepsToday, device_active_kcal_estimate_today: ctx.activity.deviceActiveKcalToday,
        current_steps_average: ctx.activity.currentStepsAvg, current_steps_days: ctx.activity.currentDays,
        baseline_steps_average: ctx.activity.baselineStepsAvg, baseline_steps_days: ctx.activity.baselineDays,
        active_kcal_7d_average: ctx.activity.activeKcal7dAvg, active_kcal_days: ctx.activity.activeKcalDays,
        band: ctx.activity.band, smoothing: ctx.activity.smoothing,
      } } : {}),
    },
    lists: { eats: ctx.lists.eats, avoid: ctx.lists.avoid,
      ...(ctx.lists.eatsMore ? { eats_not_shown: more(ctx.lists.eatsMore, "search_foods") } : {}),
      ...(ctx.lists.avoidMore ? { avoid_not_shown: more(ctx.lists.avoidMore, "search_foods") } : {}) },
    ...(ctx.profile ? { profile: ctx.profile } : {}), recipes: ctx.recipes,
    ...(ctx.recipesMore ? { recipes_not_shown: more(ctx.recipesMore, "get_recipes") } : {}),
  });
  let trimmed = context, rendered = renderDataBlock("context", "your day", body(trimmed));
  const shrink: ((c: CoachContext) => CoachContext)[] = [
    (c) => ({ ...c, recipes: c.recipes.slice(0, 5), recipesMore: c.recipesMore + Math.max(0, c.recipes.length - 5) }),
    (c) => ({ ...c, lists: { ...c.lists, eats: c.lists.eats.slice(0, 15), eatsMore: c.lists.eatsMore + Math.max(0, c.lists.eats.length - 15) } }),
    (c) => ({ ...c, lists: { ...c.lists, avoid: c.lists.avoid.slice(0, 15), avoidMore: c.lists.avoidMore + Math.max(0, c.lists.avoid.length - 15) } }),
    (c) => ({ ...c, recipes: [], recipesMore: c.recipesMore + c.recipes.length }),
    (c) => ({ ...c, day: { ...c.day, entries: c.day.entries.slice(-6), entriesMore: (c.day.entriesMore ?? 0) + Math.max(0, c.day.entries.length - 6) } }),
  ];
  for (const step of shrink) { if (estimateTokens(rendered) <= CONTEXT_TOKEN_CAP) break; trimmed = step(trimmed); rendered = renderDataBlock("context", "your day", body(trimmed)); }
  return rendered;
}
