import type { SupabaseClient } from "@supabase/supabase-js";
import type { z } from "zod";
import { hydrateChart, KCAL_WEEK_DEFAULT_DAYS, MACROS_TREND_DEFAULT_DAYS, trendDays, type ChartArgs, type NutritionChartRow,
  type WeightChartRow } from "@/lib/coach/blocks/hydrate-chart";
import { bodyChartSpan, bodyDaysOf, bodySummary, hydrateBodyChart, isBodyChart, noBodyDays } from "@/lib/coach/blocks/hydrate-body-chart";
import { quickSwapData } from "@/lib/coach/quick-swap";
import { hydrateFoodIdeas } from "@/lib/coach/blocks/hydrate-food-ideas";
import { hydrateFoodSearch, type FoodSearchArgs } from "@/lib/coach/blocks/hydrate-food-search";
import { hydrateCalendarEvents, type calendarCardArgsSchema } from "@/lib/coach/blocks/calendar-events";
import { hydrateGutCheckin } from "@/lib/coach/blocks/gut-checkin";
import { hydrateQuickReplies } from "@/lib/coach/blocks/quick-replies";
import { choicesLeftOut, hydrateShowCard, partsLeftOut, type ShowCardArgs } from "@/lib/coach/blocks/show-card";
import type { FoodHit, RecipeSuggestionResult } from "@/lib/coach/executors";
import { uiBlockSchema, type UiBlock, type UiNode } from "@/lib/coach/ui-blocks";
import type { NormalizedSample } from "@/lib/health/contract";
import { localDateOf, rollUpDay } from "@/lib/health/daily";
import type { ConstraintProfile } from "@/lib/policy/constraints";
import type { CoachContext } from "@/lib/server/coach-context";
import { photoChoices } from "@/lib/coach/blocks/post-draft";
import { searchesOf, type findProductsInput } from "@/lib/coach/blocks/products";
import { readBodyChart } from "@/lib/server/coach-body-chart";
import { readIntakeWindow, recentRecordedDates } from "@/lib/server/intake-window";
import { mealPhotos } from "@/lib/server/meal-photos";
import { TREND_MAX_DAYS } from "@/lib/coach/chart-grammar";
import { RECIPE_IDEAS_INSTEAD } from "@/lib/recipe-pilot-copy";

export type DirectBlockToolName = "show_chart" | "quick_replies" | "gut_checkin" | "show_card" | "show_photos" | "draft_post" | "find_products" | "calendar_card";
export type BlockHydrationContext = {
  admin: SupabaseClient; userId: string; date: string; tz: string; context: CoachContext | null;
  profile: ConstraintProfile; newId: () => string; weightUnit?: "lb" | "kg"; today?: string; signal?: AbortSignal; now?: string;
  /** A connected app without the health permission gets one that refuses. */
  readBody?: typeof readBodyChart;
};
export type HydratedTool = { data: unknown; block: UiBlock | null };

const DAY_MS = 86_400_000;
const shiftDate = (date: string, days: number) => new Date(Date.parse(`${date}T12:00:00.000Z`) + days * DAY_MS).toISOString().slice(0, 10);
const validBlock = (candidate: UiBlock | null): UiBlock | null => { const p = candidate && uiBlockSchema.safeParse(candidate); return p?.success ? p.data : null; };

async function weightRows(ctx: BlockHydrationContext, days: number): Promise<WeightChartRow[]> {
  const from = shiftDate(ctx.date, -(days - 1));
  const lower = new Date(Date.parse(`${from}T00:00:00Z`) - DAY_MS).toISOString();
  const upper = new Date(Date.parse(`${ctx.date}T00:00:00Z`) + 2 * DAY_MS).toISOString();
  const { data, error } = await ctx.admin.from("health_samples")
    .select("value, unit, start_time, end_time, tz, device_label, vendor_sample_id, health_sources(kind)")
    .eq("user_id", ctx.userId).eq("type", "body_mass").gte("start_time", lower).lt("start_time", upper)
    .order("start_time", { ascending: true });
  if (error) throw error;
  type WeightSample = Omit<NormalizedSample, "type"> & { health_sources: { kind: string } | null };
  const buckets = new Map<string, NormalizedSample[]>();
  for (const raw of (data ?? []) as unknown as WeightSample[]) {
    const sample: NormalizedSample = {
      type: "body_mass", value: Number(raw.value), unit: raw.unit, start_time: raw.start_time, end_time: raw.end_time,
      tz: raw.tz, device_label: raw.device_label ?? undefined, vendor_sample_id: raw.vendor_sample_id ?? undefined, source_kind: raw.health_sources?.kind,
    };
    const date = localDateOf(sample.start_time, sample.tz);
    if (date >= from && date <= ctx.date) (buckets.get(date) ?? buckets.set(date, []).get(date)!).push(sample);
  }
  return [...buckets].sort(([a], [b]) => a.localeCompare(b)).flatMap(([localDate, samples]) => {
    const kg = rollUpDay(samples, samples[0].tz).body_mass_kg;
    return kg === null ? [] : [{ localDate, bodyMassKg: kg }];
  });
}

async function nutritionWindow(ctx: BlockHydrationContext, args: ChartArgs): Promise<{ rows: NutritionChartRow[]; range: { start: string; end: string } }> {
  const today = ctx.today ?? ctx.date;
  if (args.chart === "kcal_week" && args.days === undefined) {
    const dates = await recentRecordedDates(ctx.admin, ctx.userId, { from: shiftDate(ctx.date, -(TREND_MAX_DAYS - 1)), to: ctx.date, count: KCAL_WEEK_DEFAULT_DAYS, signal: ctx.signal });
    if (!dates.length) return { rows: [], range: { start: ctx.date, end: ctx.date } };
    const rows = await readIntakeWindow(ctx.admin, ctx.userId, { dates }, { today, signal: ctx.signal });
    return { rows, range: { start: rows[0]?.date ?? dates[0], end: rows.at(-1)?.date ?? dates.at(-1)! } };
  }
  const days = trendDays(args.days, args.chart === "macros_trend" ? MACROS_TREND_DEFAULT_DAYS : KCAL_WEEK_DEFAULT_DAYS);
  const range = { start: shiftDate(ctx.date, -(days - 1)), end: ctx.date };
  return { rows: await readIntakeWindow(ctx.admin, ctx.userId, { from: range.start, to: range.end }, { today, signal: ctx.signal }), range };
}

async function chartBlock(args: ChartArgs, ctx: BlockHydrationContext): Promise<UiBlock | null> {
  ctx.signal?.throwIfAborted();
  if (args.chart === "weight_trend") {
    let unit = ctx.weightUnit;
    if (!unit) {
      const { data, error } = await ctx.admin.from("user_settings").select("weight_unit").eq("user_id", ctx.userId).maybeSingle();
      if (error) throw error;
      unit = data?.weight_unit === "kg" ? "kg" : "lb";
    }
    return hydrateChart(args, { id: ctx.newId(), weightUnit: unit, weightRows: await weightRows(ctx, args.days ?? 30) });
  }
  if (isBodyChart(args.chart)) {
    const range = { start: shiftDate(ctx.date, -(bodyChartSpan(args.chart, args.days) - 1)), end: ctx.date };
    const read = await (ctx.readBody ?? readBodyChart)(ctx.admin, ctx.userId, args.chart, range, { tz: ctx.tz, today: ctx.today ?? ctx.date });
    return hydrateBodyChart(args.chart, { id: ctx.newId(), range, ...read });
  }
  if (args.chart === "macros_today") {
    const day = ctx.context?.day, targets = day?.targets ?? null;
    return hydrateChart(args, { id: ctx.newId(), day: day && targets ? { consumed: day.consumed, targets, partial: day.consumedPartial || day.nutritionUnchecked === true } : undefined });
  }
  const { rows, range } = await nutritionWindow(ctx, args);
  return hydrateChart(args, { id: ctx.newId(), nutritionRows: rows, range });
}

export const isDirectBlockTool = (name: string): name is DirectBlockToolName =>
  name === "show_chart" || name === "quick_replies" || name === "gut_checkin" || name === "show_card" || name === "show_photos" || name === "draft_post" || name === "find_products" || name === "calendar_card";

export async function runDirectBlockTool(name: DirectBlockToolName, args: unknown, ctx: BlockHydrationContext): Promise<HydratedTool> {
  if (name === "gut_checkin") {
    const today = ctx.today ?? ctx.date, date = (args as { date?: string }).date ?? (ctx.date < today ? ctx.date : today);
    const card = validBlock(hydrateGutCheckin(ctx.newId(), { date }, today));
    return card?.kind === "gut_checkin" ? { block: card, data: { ok: true, block: "gut_checkin", date: card.date } }
      : { block: null, data: { available: false, message: "A check-in is for today or an earlier day." } };
  }
  if (name === "calendar_card") {
    const card = hydrateCalendarEvents(ctx.newId(), args as z.infer<typeof calendarCardArgsSchema>, ctx.tz, ctx.now ? new Date(ctx.now) : new Date());
    return "problem" in card ? { block: null, data: { available: false, message: card.problem } }
      : { block: validBlock(card), data: { ok: true, block: "calendar_events", events: card.events.length } };
  }
  if (name === "show_photos") {
    const { photos, older } = await mealPhotos(ctx.admin, ctx.userId, args as { from: string; to: string }, ctx.tz);
    const block = validBlock({ kind: "photos", v: 1, id: ctx.newId(), photos });
    return block ? { block, data: { ok: true, block: "photos", photos: photos.map(({ date, at, title }) => ({ date, at, title })), ...(older ? { older_left_out: true } : {}) } }
      : { block: null, data: { available: false, message: "No meal was logged with a photo on these days." } };
  }
  if (name === "draft_post") {
    const { caption, from, to, at, place } = args as { caption: string; from?: string; to?: string; at?: string; place?: string }, day = from ?? to;
    const photos = day ? photoChoices((await mealPhotos(ctx.admin, ctx.userId, { from: day, to: to ?? day }, ctx.tz)).photos, at) : [];
    const block = validBlock({ kind: "post_draft", v: 1, id: ctx.newId(), caption, photos, ...(day && !photos.length ? { noPhoto: true } : {}), ...(place === "other" ? { place } : {}) });
    return block ? { block, data: { ok: true, block: "post_draft", published: false, photos: photos.map(({ date, at, title }) => ({ date, at, title })),
      ...(day && !photos.length ? { no_photo: "No meal was logged with a photo on these days. On the card they can choose a photo from their phone." } : {}) } }
      : { block: null, data: { available: false, message: "That caption cannot go on a card." } };
  }
  if (name === "find_products") {
    const block = validBlock({ kind: "products", v: 1, id: ctx.newId(), at: new Date().toISOString(), searches: searchesOf(args as z.infer<typeof findProductsInput>) });
    return block?.kind === "products" ? { block, data: { ok: true, block: "products", searching: block.searches.map((s) => s.query), bought: false, prices: "Only the person sees them, on the card." } }
      : { block: null, data: { available: false, message: "These words cannot be searched for." } };
  }
  if (name === "show_card") {
    const card = validBlock(hydrateShowCard(ctx.newId(), args as ShowCardArgs, ctx.context, ctx.today));
    if (card?.kind === "ui" && card.root.type === "card") {
      const shown = card.root.children as UiNode[], left = partsLeftOut(args as ShowCardArgs, shown);
      const choices = choicesLeftOut(args as ShowCardArgs, shown);
      return { block: card, data: { ok: true, block: "card", parts: shown.map((c) => c.type),
        ...(left.length ? { notShown: left, message: "These parts are not on the card. Say what matters of them in your reply." } : {}),
        ...(choices.length ? { choicesNotShown: choices } : {}) } };
    }
    return { block: null, data: { available: false, message: "None of those parts has anything to show yet." } };
  }
  const block = validBlock(name === "show_chart" ? await chartBlock(args as ChartArgs, ctx) : hydrateQuickReplies(ctx.newId(), (args as { options: string[] }).options));
  if (!block) {
    const chart = (args as ChartArgs).chart;
    const msg = name !== "show_chart" ? "No safe reply options were available."
      : chart === "weight_trend" ? "No weigh-ins yet." : chart === "macros_today" ? "Today's macro data is unavailable." : isBodyChart(chart) ? noBodyDays(chart) : "No logged days yet.";
    return { block: null, data: { available: false, message: msg } };
  }
  return {
    block,
    data: name === "show_chart"
      ? { ok: true, block: "chart", chart: block.kind === "chart" ? block.chart : "unknown", points: block.kind === "chart" ? block.series.reduce((t, s) => t + s.points.length, 0) : 0,
        ...(block.kind === "chart" && isBodyChart(block.chart) ? { summary: bodySummary(block.chart, bodyDaysOf(block), block.unit) } : {}) }
      : { ok: true, block: "quick_replies", options: block.kind === "quick_replies" ? block.options.length : 0 },
  };
}

export const hydrateRecipeResults = (id: string, result: RecipeSuggestionResult): UiBlock => ({
  kind: "recipe_results", v: 1, id, recipes: result.candidates, limitations: result.noResultReasons.slice(0, 5),
  ...(typeof result.exactMatch === "boolean" ? { exactMatch: result.exactMatch } : {}),
});

export function hydrateResolvedTool(name: string, args: unknown, data: unknown, ctx: BlockHydrationContext): HydratedTool {
  if (name === "search_foods") {
    const search = args as FoodSearchArgs, hits = Array.isArray(data) ? data as FoodHit[] : [];
    const block = validBlock(hydrateFoodSearch(ctx.newId(), search, hits, ctx.profile));
    if (!search.intent || search.intent === "lookup") return { block: null, data: hits.slice(0, search.limit ?? 5) };
    const statusCounts = { eats: 0, avoid: 0, neutral: 0 };
    if (block?.kind === "food_search") for (const row of block.results) statusCounts[row.status] += 1;
    return { block, data: { ok: true, block: "food_search", matches: block?.kind === "food_search" ? block.results.length : 0, names: block?.kind === "food_search" ? block.results.map((r) => r.name) : [], statusCounts } };
  }
  if (name === "suggest_options" || name === "compose_meal") {
    const isRecipe = (args as { kind?: string }).kind === "recipe";
    if (name === "suggest_options" && isRecipe && !Array.isArray(data)) {
      const result = data as RecipeSuggestionResult;
      return {
        block: validBlock(hydrateRecipeResults(ctx.newId(), result)),
        data: { ok: true, block: "recipe_results", recipes: result.candidates.map((r) => ({ id: r.recipeId, name: r.name })), limitations: result.noResultReasons, ...(typeof result.exactMatch === "boolean" ? { exactMatch: result.exactMatch } : {}) },
      };
    }
    const block = validBlock(hydrateFoodIdeas(ctx.newId(), name === "compose_meal" ? [data] : data));
    const message = (data as { message?: unknown })?.message;
    const quick = args as { kind?: string; slot?: string; maxMinutes?: number };
    const slot = ctx.context?.day?.slots?.find(s => s.slot === quick.slot);
    const canSwap = name === "suggest_options" && (!slot || (slot.state === "pending" && !slot.skipped));
    return {
      block,
      data: block?.kind === "food_ideas" ? {
        ok: true, block: "food_ideas",
        ideas: block.ideas.map((idea) => ({
          ...(canSwap ? quickSwapData(idea, quick, ctx.date) : {}),
          wish: idea.wish, slot: idea.slot, itemNames: idea.items.map((i) => i.name), fitsTarget: idea.fitsTarget,
          composerAdded: idea.items.flatMap((i) => (i.addedFor ? [{ name: i.name, for: i.addedFor }] : [])),
        })),
        ...(typeof message === "string" && message.trim() ? { message } : {}), ...(isRecipe ? { notice: RECIPE_IDEAS_INSTEAD } : {}),
      } : { ok: true, block: "food_ideas", ideas: [] },
    };
  }
  return { block: null, data };
}
