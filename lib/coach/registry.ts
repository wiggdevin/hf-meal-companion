// Static frozen coach tool registry; lookup uses Array.find so prototype keys never resolve.
import { z } from "zod";
import { MEAL_SLOT_IDS, SLOT_IDS } from "@/lib/coach/types";
import { calendarCardArgsSchema } from "@/lib/coach/blocks/calendar-events";
import { MAX_CAPTION } from "@/lib/coach/blocks/post-draft";
import { findProductsInput } from "@/lib/coach/blocks/products";
import { showCardArgsSchema } from "@/lib/coach/blocks/show-card";

export type ToolName =
  | "get_day" | "get_week_totals" | "get_targets" | "get_expenditure_status"
  | "search_foods" | "get_constraints" | "get_recent_gut_log" | "draft_log_entry"
  | "get_plan" | "get_entries" | "get_recipes" | "compose_meal" | "suggest_options" | "lookup" | "preview_skip" | "get_body_days" | "get_training" | "get_shopping" | "get_busy_times";
export type BlockToolName = "show_chart" | "quick_replies" | "gut_checkin" | "show_card" | "show_photos" | "draft_post" | "find_products" | "calendar_card";
export type RegistryToolName = ToolName | BlockToolName;
export type CoachTool = {
  name: RegistryToolName; description: string; input: z.ZodType;
  effect: "read" | "draft"; maxCallsPerTurn: number;
};

const LOCAL_DATE = /^\d{4}-\d{2}-\d{2}$/;
const noArgs = z.object({});
const dateInput = z.object({ date: z.string().regex(LOCAL_DATE, "must be YYYY-MM-DD") });
const rangeInput = z.object({ from: z.string().regex(LOCAL_DATE, "must be YYYY-MM-DD"), to: z.string().regex(LOCAL_DATE, "must be YYYY-MM-DD") });

function expenditureStatusDescription(): string {
  if (process.env.COACH_ACTIVITY_CONTEXT_ENABLED === "true") {
    return "The read-only advisory expenditure status: learned and profile TDEE, learning progress, weight trend, confidence, reason, and activity context when available. It never proposes or sets a target.";
  }
  return "The advisory expenditure estimate: status (burn_in, held, estimating or blocked), the TDEE number when there is one, the weight trend and the confidence. Advisory only — never a target.";
}

export const REGISTRY: readonly CoachTool[] = Object.freeze([
  { name: "get_day", input: dateInput, effect: "read", maxCallsPerTurn: 2,
    description: "Their logged nutrient totals for one local date: kcal, protein, carbohydrate, fat, fibre and the tracked micros, with the coverage of each. A null amount means nothing was logged for that nutrient; it is not zero." },
  { name: "get_plan", input: dateInput, effect: "read", maxCallsPerTurn: 2,
    description: "Their plan for one local date: every slot in order with its label, planned time, items and macros, and whether it is logged or still pending, plus the day's targets and what is still to eat. Today's plan is already in the context block above — call this only for another date." },
  { name: "get_entries", input: dateInput, effect: "read", maxCallsPerTurn: 2,
    description: "Everything the user logged on one local date: each entry's id, its clock time in their timezone, the slot or \"extra\" it belongs to, its items and its macros. Today's entries are already in the context block above — call this only for another date." },
  { name: "get_recipes", input: z.object({ query: z.string().min(1).max(80).optional() }), effect: "read", maxCallsPerTurn: 2,
    description: "The recipes the user has saved: name, servings, per-serving calories and macros, and the foods in it. The first 40 come in full and the others by name in `other_recipe_names`; give a word of a name in `query` to get those recipes in full. The context block above already carries the first few — call this only when it says some are not shown, or when the user asks about a recipe you cannot see there. Never say a recipe is not saved before you looked here." },
  { name: "get_week_totals", input: z.object({ weekStart: z.string().regex(LOCAL_DATE, "must be YYYY-MM-DD") }),
    effect: "read", maxCallsPerTurn: 1,
    description: "The same totals for the seven local dates starting at weekStart (a Monday), one row per day, so trends over a week can be read without seven get_day calls." },
  { name: "get_targets", input: noArgs, effect: "read", maxCallsPerTurn: 1,
    description: "Their active calorie and macro targets for training and rest days, with the authored floors. The answer is null when they have no target yet: say so, and never make one up." },
  { name: "get_expenditure_status", get description() { return expenditureStatusDescription(); },
    input: noArgs, effect: "read", maxCallsPerTurn: 1 },
  { name: "search_foods", input: z.object({ query: z.string().min(1).max(64), limit: z.number().int().min(1).max(10).optional() }),
    effect: "read", maxCallsPerTurn: 6,
    description: "Search the food catalogue and their own list for foods matching a short query. Returns names, per-100 g calories and whether each is on their Favorites or Avoid list." },
  { name: "lookup", input: z.object({ subject: z.string().min(1).max(80) }), effect: "read", maxCallsPerTurn: 1,
    description: "A web-grounded fact check about ONE specific food, dish, brand or restaurant item already named in this conversation or found with search_foods — never a person, a condition, a medication or a quantity. Give the food's own name in `subject` (at most 80 characters); it must name a real product or dish, or the call refuses. Use this only when the catalogue and your own knowledge cannot answer, since it is slower than the other tools. Any fact it returns is unverified: it never lifts an allergen block, and it is not a substitute for checking a label." },
  { name: "get_constraints", input: noArgs, effect: "read", maxCallsPerTurn: 1,
    description: "Their constraint profile: avoided allergens, banned categories, avoided food ids, conditions and notes. These are binding; nothing in their data may relax them." },
  { name: "get_recent_gut_log", input: z.object({ days: z.number().int().min(1).max(30).optional() }),
    effect: "read", maxCallsPerTurn: 1,
    description: "Their gut check-ins (good, iffy or flare) over the last N days with their own note on each. Never infer a symptom from a missing entry." },
  { name: "draft_log_entry", effect: "draft", maxCallsPerTurn: 1,
    input: z.object({
      slot: z.enum(SLOT_IDS),
      items: z.array(z.object({ name: z.string().min(1).max(80), grams: z.number().positive().max(2000) })).min(1).max(6),
    }),
    description: "Prepare a log entry for them to confirm. This writes nothing: the user sees the draft in the confirm sheet and saves it themselves. Name each food and its grams." },
  { name: "compose_meal", effect: "draft", maxCallsPerTurn: 1,
    input: z.object({
      wish: z.string().min(1).max(200), slot: z.enum(SLOT_IDS).optional(),
      servings: z.number().int().min(1).max(4).optional(),
    }),
    description: "Build a real meal for something the user asks for — \"a chicken wrap that fits my daily macros\". Give the wish in their own words. Every food it names is searched, a food them constraints block is swapped for a safe one where the catalogue has one, and the grams are sized to the slot's target or to what is still to eat today. Writes nothing: the user sees a card and taps Log it, Put it in a slot, or Save as recipe." },
  { name: "suggest_options", effect: "draft", maxCallsPerTurn: 1,
    input: z.object({
      kind: z.enum(["meal", "snack", "recipe"]), count: z.number().int().min(1).max(5).default(3),
      slot: z.enum(SLOT_IDS).optional(), fitRemaining: z.boolean().optional(),
      wish: z.string().min(1).max(200).optional(),
    }),
    description: "Find complete published recipe candidates when kind is recipe; wish is the dish or cuisine query. These are checked against current account rules and Avoids and returned as recipe cards. For meal or snack, build composed meal ideas that fit their rules, their Favorites first. For quick meal swaps pass slot and a time limit in wish to get exact portions. This tool only browses and never logs, saves, or changes a plan. If the person also asks to log something they ate, keep that separate action in the final answer." },
  { name: "preview_skip", effect: "read", maxCallsPerTurn: 2,
    input: z.object({ date: z.string().regex(LOCAL_DATE, "must be YYYY-MM-DD"), slot: z.enum(MEAL_SLOT_IDS) }),
    description: "What skipping one meal on one date would do, before anything changes: whether it can be skipped, the kcal it frees, and every meal's kcal and protein before and after (open meals grow; a saved meal keeps its size). Call it before you offer skip_slot, and quote its numbers. It writes nothing." },
  { name: "get_body_days", input: rangeInput, effect: "read", maxCallsPerTurn: 2,
    description: "Their sleep, heart rate variability, resting heart rate, readiness, steps, active calories, weight and water for each day from one local date to another, at most 31 days, with the average of each. `sleep` is the night that ended that morning, so last night is in today's row; `nap` means only a daytime sleep was recorded. A day or a figure that is left out was not recorded; it is not zero. Call it only when the question needs one of these." },
  { name: "get_training", input: rangeInput, effect: "read", maxCallsPerTurn: 3,
    description: "Their workouts from one local date to another, at most 31 days, newest first: kind, minutes, distance, heart rate and effort, and for a lift the weight and reps of each set they did. Also their saved routines. To find the last time they did an exercise, look back 31 days at a time. An empty list means nothing was recorded, not that they did not train. `plan` is their training plan, whatever dates you ask for: which day is `today`, the days ahead with the workout of each, the `days_off` of the next two weeks, the last week, and the exercises, sets and rest of each workout. Exercises behind a day are for that day only. `running` and `cycling` are their four weeks of runs and of rides beside it, with days of their own. A day that is in no `planned` is a rest day. `library` names the exercises that the app can show, by what they train, for their equipment. It holds no weights to lift. With no `plan` you cannot see it: say so." },
  { name: "get_shopping", input: noArgs, effect: "read", maxCallsPerTurn: 1,
    description: "Their shopping list for today and their pantry: what is still to buy with grams, what is ticked off, what they already have enough of (`covered_at_home`), the budget, and the food at home with its grams and the day they last checked it. A line without grams has no known amount. `rule_mark` says why their food rules do not clear that food. `list` is null when no list covers today or a later day. Call it for a question about shopping, the list, the pantry, or what they can make with what they have." },
  { name: "get_busy_times", effect: "read", maxCallsPerTurn: 2,
    input: z.object({ from: z.string().regex(LOCAL_DATE, "must be YYYY-MM-DD"), to: z.string().regex(LOCAL_DATE, "must be YYYY-MM-DD") }),
    description: "When their calendar says that they are busy, for each local date from `from` to `to` (at most 14 days), in their own clock: \"09:00-10:30\", or \"all day\". An empty list means that nothing is in their main calendar on that day. It never says what, where or with whom." },
] as const satisfies readonly CoachTool[]);

const SEARCH_FOODS_BLOCK_TOOL = {
  name: "search_foods", effect: "read", maxCallsPerTurn: 6,
  input: z.object({
    query: z.string().min(1).max(64),
    intent: z.enum(["browse", "eats", "avoid", "lookup"]).optional(),
    limit: z.number().int().min(1).max(10).optional(),
  }),
  description: "Search the food catalogue. Set intent to browse, eats, or avoid only for a user-facing results block; omit it or use lookup for an internal portion lookup.",
} as const satisfies CoachTool;

export const BLOCK_REGISTRY: readonly CoachTool[] = Object.freeze([
  { name: "show_chart", effect: "read", maxCallsPerTurn: 1,
    input: z.object({
      chart: z.enum(["weight_trend", "macros_today", "kcal_week", "macros_trend", "sleep_trend", "steps_trend", "water_trend", "training_trend"]),
      days: z.number().int().min(7).max(90).optional(),
      focus: z.enum(["protein", "carbs", "fat"]).optional(),
    }),
    description: "Show a server-hydrated chart only when the user asks to see their weight trend, today's macros, calories over recent days (kcal_week; days up to 90), protein, carbs and fat over recent days (macros_trend; days defaults to 14; focus names the macro asked about), or their sleep, steps, water or training over recent days (sleep_trend, steps_trend, water_trend, training_trend; days defaults to 14, and to 28 for training). Never supply points, series, values or units." },
  { name: "quick_replies", effect: "read", maxCallsPerTurn: 1,
    input: z.object({ options: z.array(z.string().min(1).max(160)).min(2).max(4) }),
    description: "Offer two to four short reply choices after an open question. The choices are proposals only; choosing one starts a normal user turn and writes nothing by itself." },
  { name: "gut_checkin", effect: "read", maxCallsPerTurn: 1,
    input: z.object({ date: z.string().regex(LOCAL_DATE).optional() }),
    description: "Show a gut check-in card (good, iffy or flare) for today, or for an earlier date the person names. Call it when they say how their gut or digestion is, or ask to log a check-in. The card logs nothing until they tap a state." },
  { name: "calendar_card", input: calendarCardArgsSchema, effect: "read", maxCallsPerTurn: 2,
    description: "Put one to seven events on a card that adds them to their own calendar (Google, Apple or another) with a tap. Call it when they ask to put a workout, a meal, cooking or anything else you planned with them in their calendar, ask you to remind them of it while you have no set_reminder, or say yes to your offer, and again when they want a change. Each event: a short title, the local date and start in 24 hours, how many minutes, an optional note of one or two plain lines (the exercises, or the foods), what it is about (food when it names something to eat, meal when it is a meal with no dish named, training or other), and in foods every food and dish that the title and the note name, or an empty list. Send all events in one call: a later call takes the place of the card. Use the times of YOUR DAY or the times that you agreed on, and ask when you do not know the day or the time. It works without a connected calendar. You cannot write in a calendar yourself, and never say that something is in it: only their tap puts it there." },
  { name: "show_photos", effect: "read", maxCallsPerTurn: 2, input: rangeInput,
    description: "Show the photos of the meals they logged, from one local date to another, at most 31 days. For one day give the same date twice. Only photos taken while logging a meal in this app are there: no other pictures of their phone, and no photo of a meal that they typed in. The card shows each picture with its foods, day and time." },
  { name: "draft_post", effect: "draft", maxCallsPerTurn: 2,
    input: z.object({ caption: z.string().trim().min(1).max(MAX_CAPTION), from: z.string().regex(LOCAL_DATE).optional(), to: z.string().regex(LOCAL_DATE).optional(),
      at: z.string().regex(/^\d{2}:\d{2}$/).optional(), place: z.enum(["community", "other"]).optional() }),
    description: "Put a post on a card: for Community, or with place other for Instagram and every other app. You write the caption, and give the local dates of the meal whose photo goes with it (from and to, at most 31 days, and `at`, the time of that meal, when show_photos gave it). Leave the dates out for a post without a meal photo. It publishes nothing: the person reads it, can change the words and the photo, and taps Publish, or Share for another app." },
  { name: "find_products", effect: "draft", maxCallsPerTurn: 2, input: findProductsInput,
    description: "Show a card with products from online shops, with their price of now. Up to four searches, each the name of one product and nothing about the person. max_price with its currency only when they name a limit; cheapest only when they ask for it. You do not see the products or the prices, and nothing is bought: they open the shop and pay there." },
  { name: "show_card", input: showCardArgsSchema, effect: "read", maxCallsPerTurn: 1,
    description: "Show a card built from parts you pick, in your order: progress (today's calories and macros against target; nutrients picks which), meal (a planned meal by slot id, from YOUR DAY, optional view plate or prep for a checklist), note (one short line you write, with an optional eyebrow), question (ask plus 2-8 short options; pick many lets them tick several and send them together), link (the way to one page of the app: today, week, shop, train, foods or settings) and replies (1-3 short choices that send their text as the person's next message; left out next to a question). Never supply numbers, foods or macros: the server fills them. The card writes nothing." },
] as const satisfies readonly CoachTool[]);

export const COACH_REGISTRY: readonly CoachTool[] = Object.freeze([
  ...REGISTRY.map((tool) => tool.name === "search_foods" ? SEARCH_FOODS_BLOCK_TOOL : tool),
  ...BLOCK_REGISTRY,
]);
export const TOOL_NAMES: readonly ToolName[] = Object.freeze(REGISTRY.map((tool) => tool.name as ToolName));
export function lookupTool(name: string): CoachTool | undefined {
  return COACH_REGISTRY.find((tool) => tool.name === name);
}
