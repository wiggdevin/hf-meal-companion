import { jevConfigured } from "@/lib/ai/provider-env";
import type { Answers, ChoiceAnswer } from "@/lib/ai/jev-types";
import { baseQuestions } from "@/lib/coach/intent-questions";
import { mayReachJev } from "@/lib/profile/taste-safety";
import type { Intent as BaseIntent } from "@/lib/coach/intent-types";
import type { SlotId } from "@/lib/coach/types";
import { ACTION_SPECS, actionSpecFor, type ActionIntentArgs } from "@/lib/coach/actions";
import { choiceConfidence, FAST_PATH_ARGUMENT_CONFIDENCE, type ExtractedNumber, type MissingArgs } from "@/lib/coach/intent-args";
import { bodyChartOf, chartSpanDays, clampTrendDays, focusMacro, isThisWeekOnly, mentionsMacro, OPEN_TREND_DAYS, OVER_TIME } from "@/lib/coach/chart-grammar";
import type { ChartName } from "@/lib/coach/blocks/hydrate-chart";

export { intentQuestions } from "@/lib/coach/intent-questions";
export { chartSpanDays } from "@/lib/coach/chart-grammar";
export { FAST_PATH_ARGUMENT_CONFIDENCE, type ExtractedNumber } from "@/lib/coach/intent-args";
export type { Intent } from "@/lib/coach/intent-types";

type ClassifiedIntent = BaseIntent | "show_chart";
export const FAST_PATH_CONFIDENCE_MUTATING = 0.95;
export const FAST_PATH_CONFIDENCE_SUGGEST = 0.90;
export const UNSURE_FLOOR = 0.5;
export const MECHANICAL_INTENTS: readonly ClassifiedIntent[] = [
  "suggest_options", "show_chart",
  ...ACTION_SPECS.flatMap((spec) => (spec.fastPath ? [spec.kind as ClassifiedIntent] : [])),
];

const UNIT = "minutes?|mins?|min|hours?|hrs?|hr|h|cups?|ml|oz|kg|lbs?|pounds?", NUM = "\\d+(?:\\.\\d+)?", ONE = "an?|one";
const UNIT_MAP: Record<string, NonNullable<ExtractedNumber["unit"]>> = {
  minute: "min", minutes: "min", min: "min", mins: "min", m: "min",
  hour: "hour", hours: "hour", hr: "hour", hrs: "hour", h: "hour",
  cup: "cup", cups: "cup", ml: "ml", oz: "oz", kg: "kg", lb: "lb", lbs: "lb", pound: "lb", pounds: "lb",
};
const unitOf = (raw: string | undefined): ExtractedNumber["unit"] => UNIT_MAP[(raw ?? "").toLowerCase()] ?? null;
const amount = (word: string) => (/^(?:an?|one)$/i.test(word) ? 1 : Number.parseFloat(word));
type NumRead = { value: number; unit: ExtractedNumber["unit"] } | null;
// Most-specific compound patterns first so claimed spans are never re-parsed.
const NUM_PATTERNS: readonly { re: RegExp; read: (m: RegExpExecArray) => NumRead }[] = [
  { re: new RegExp(`\\b(${NUM}\\s*|(?:${ONE})\\s+)-?\\s*(?:hours?|hrs?|hr|h)\\s*(?:and\\s+)?(\\d+)\\s*(?:minutes?|mins?|min|m)\\b`, "gi"), read: (m) => ({ value: amount(m[1].trim()) * 60 + Number(m[2]), unit: "min" }) },
  { re: new RegExp(`\\b(\\d+)\\s+(\\d+)\\s*/\\s*(\\d+)(?:\\s*-?\\s*(${UNIT}))?\\b`, "gi"), read: (m) => (Number(m[3]) === 0 ? null : { value: Number(m[1]) + Number(m[2]) / Number(m[3]), unit: unitOf(m[4]) }) },
  { re: new RegExp(`\\b(${NUM}|${ONE})\\s+(?:and\\s+a\\s+half\\s+(${UNIT})|(${UNIT})\\s+and\\s+a\\s+half)\\b`, "gi"), read: (m) => ({ value: amount(m[1]) + 0.5, unit: unitOf(m[2] ?? m[3]) }) },
  { re: new RegExp(`\\b(\\d+)\\s*/\\s*(\\d+)(?:\\s*-?\\s*(${UNIT}))?\\b`, "gi"), read: (m) => (Number(m[2]) === 0 ? null : { value: Number(m[1]) / Number(m[2]), unit: unitOf(m[3]) }) },
  { re: /\bhalf\s+an?\s+hour\b/gi, read: () => ({ value: 30, unit: "min" }) },
  { re: new RegExp(`\\bhalf\\s+(?:an?\\s+)?(${UNIT})\\b`, "gi"), read: (m) => ({ value: 0.5, unit: unitOf(m[1]) }) },
  { re: /\ban\s+hour\b/gi, read: () => ({ value: 1, unit: "hour" }) },
  { re: /\ba\s+cup\b/gi, read: () => ({ value: 1, unit: "cup" }) },
  { re: new RegExp(`\\b(${NUM})(?:(?:\\s*-\\s*|\\s+)(${UNIT}))?\\b`, "gi"), read: (m) => ({ value: Number.parseFloat(m[1]), unit: unitOf(m[2]) }) },
];
export function extractNumbers(message: string): ExtractedNumber[] {
  const claimed: { start: number; end: number }[] = [], found: (ExtractedNumber & { at: number })[] = [];
  for (const { re, read } of NUM_PATTERNS) {
    for (const match of message.matchAll(re)) {
      const start = match.index, end = start + match[0].length;
      if (claimed.some((span) => start < span.end && end > span.start)) continue;
      const value = read(match as RegExpExecArray);
      if (value !== null && Number.isFinite(value.value)) { claimed.push({ start, end }); found.push({ ...value, raw: match[0], at: start }); }
    }
  }
  return found.sort((a, b) => a.at - b.at).map(({ value, unit, raw }) => ({ value, unit, raw }));
}

type IntentArgs = ActionIntentArgs & {
  log_food: MissingArgs & { foodsMentioned?: string[] }; plan_meal: MissingArgs;
  suggest_options: MissingArgs & { kind: "meal" | "snack" | "recipe"; count: number; fitRemaining: boolean; slot?: SlotId };
  update_profile: MissingArgs; set_targets: MissingArgs; use_shopping_list: MissingArgs;
  show_chart: MissingArgs & { chart?: ChartName; days?: number; focus?: "protein" | "carbs" | "fat" };
  question: MissingArgs; other: MissingArgs;
};
type RawIntentAnswers = Answers<ReturnType<typeof baseQuestions>> & { which_number?: ChoiceAnswer<Record<string, string>> };
type IntentResultFor<I extends ClassifiedIntent> = {
  [K in I]: { intent: K; confidence: number; args: IntentArgs[K]; argConfidence: Record<string, number>; raw: RawIntentAnswers };
}[I];
export type IntentResult<I extends BaseIntent = BaseIntent> = IntentResultFor<I>;
export type ClassifiedIntentResult<I extends ClassifiedIntent = ClassifiedIntent> = IntentResultFor<I>;
export type IntentFallbackReason = "none" | "below_threshold" | "missing_arg" | "grounding" | "jev_down" | "clarifying";
const noulConfidence = (a: { noul?: number } | undefined) => (typeof a?.noul === "number" ? Math.max(a.noul, 1 - a.noul) : 0);

/** "Chart my training by day" wants days, and the open range of training is drawn by week. */
const EACH_DAY_BAR = /\b(?:(?:by|each|per) day|daily)\b/i;
function chartArgs(message: string): IntentArgs["show_chart"] {
  const span = chartSpanDays(message), days = span === null ? null : clampTrendDays(span, OPEN_TREND_DAYS), overTime = OVER_TIME.test(message);
  const body = bodyChartOf(message);
  if (body === "unclear") return { missing: ["chart"] };
  if (body) return { chart: body, ...(days !== null ? { days } : EACH_DAY_BAR.test(message) ? { days: OPEN_TREND_DAYS } : {}) };
  if (/\b(?:weight|weigh[- ]?in|body mass)\b/i.test(message)) return { chart: "weight_trend" };
  if (mentionsMacro(message)) {
    const focus = focusMacro(message), withFocus = focus ? { focus } : {};
    if (days !== null) return { chart: "macros_trend", days, ...withFocus };
    if (overTime) return { chart: "macros_trend", days: OPEN_TREND_DAYS, ...withFocus };
    if (/\bmacros?\b/i.test(message)) return { chart: "macros_today" };
    if (focus) return { chart: "macros_trend", days: OPEN_TREND_DAYS, focus };
  }
  if (/\b(?:week|weekly|calories|calorie|kcal)\b/i.test(message)) {
    return isThisWeekOnly(message) ? { chart: "kcal_week" } : days !== null ? { chart: "kcal_week", days } : overTime ? { chart: "kcal_week", days: OPEN_TREND_DAYS } : { chart: "kcal_week" };
  }
  return { missing: ["chart"] };
}
const SLOT_PATTERNS: Record<SlotId, RegExp> = {
  coffee: /\bcoffee\b/i, "pouches-pre": /\b(?:pre[- ]training(?: carbs?)?|pouches?)\b/i, "post-refuel": /\b(?:post[- ](?:training|workout)(?: refuel)?|refuel)\b/i,
  "meal-1": /\b(?:meal\s*(?:1|one)|first meal|breakfast)\b/i, "meal-2": /\b(?:meal\s*(?:2|two)|second meal|lunch)\b/i, "meal-3": /\b(?:meal\s*(?:3|three)|third meal|dinner)\b/i,
  "meal-4": /\b(?:meal[-\s]*(?:4|four)|fourth meal)\b/i, "meal-5": /\b(?:meal[-\s]*(?:5|five)|fifth meal)\b/i, "meal-6": /\b(?:meal[-\s]*(?:6|six)|sixth meal)\b/i,
  "hot-chocolate": /\bhot chocolate\b/i,
};

export async function classifyIntent(
  message: string, ctx: { now: string; userId?: string; foodsMentioned?: string[] },
): Promise<ClassifiedIntentResult | null> {
  if (!jevConfigured() || !mayReachJev(message)) return null;
  const modules = await Promise.all([import("@/lib/ai/typesafe"), import("@/lib/ai/payloads")]).catch((error: unknown) => {
    console.warn(`[coach] intent skipped: TypeSafe module unavailable (${(error instanceof Error ? error.message : "unknown").slice(0, 200)})`);
    return null;
  });
  if (!modules) return null;
  const [typesafe, payloads] = modules, numbers = extractNumbers(message);
  const answers = await typesafe.systemOne(payloads.intentPayload({
    message, now: ctx.now, numbers, ...(ctx.foodsMentioned ? { foodsMentioned: ctx.foodsMentioned } : {}),
  }), { userId: ctx.userId, deadlineMs: 3_000 });
  if (!answers) return null;
  const raw = answers as RawIntentAnswers, intent = raw.intent.choice, confidence = raw.intent.confidence;
  const out = <I extends ClassifiedIntent>(i: I, args: IntentArgs[I], argConfidence: Record<string, number>) =>
    ({ intent: i, confidence, args, argConfidence, raw }) as ClassifiedIntentResult<I>;
  switch (intent) {
    case "log_food":
      return out(intent, ctx.foodsMentioned?.length ? { foodsMentioned: ctx.foodsMentioned } : {}, ctx.foodsMentioned?.length ? { foodsMentioned: 1 } : {});
    case "suggest_options": {
      const slot = raw.suggest_slot?.choice;
      const namedSlot = slot && slot !== "none" && SLOT_PATTERNS[slot].test(message) ? slot : undefined;
      const parsedCount = numbers.some((c) => c.unit === null && c.value === Number(raw.suggest_count.choice));
      return out(intent, { kind: raw.suggest_kind.choice, count: Number(raw.suggest_count.choice), fitRemaining: raw.fit_remaining.noul > UNSURE_FLOOR, ...(namedSlot ? { slot: namedSlot } : {}) }, {
        kind: choiceConfidence(raw.suggest_kind), count: parsedCount ? 1 : choiceConfidence(raw.suggest_count),
        fitRemaining: noulConfidence(raw.fit_remaining), mentionsSpecificFoods: noulConfidence(raw.mentions_specific_foods),
        mentionsSize: noulConfidence(raw.mentions_size), ...(namedSlot ? { slot: 1 } : {}),
      });
    }
    case "show_chart": {
      const args = chartArgs(message);
      return out(intent, args, args.chart ? { chart: 1, ...(args.days !== undefined ? { days: 1 } : {}), ...(args.focus !== undefined ? { focus: 1 } : {}) } : {});
    }
    case "update_profile": case "set_targets": case "plan_meal": case "question": case "other": return out(intent, {}, {});
    default: {
      const read = actionSpecFor(intent)?.intent?.extract({ numbers, raw, message, ...(ctx.foodsMentioned ? { foodsMentioned: ctx.foodsMentioned } : {}) }) ?? { args: {}, argConfidence: {} };
      return out(intent, read.args as IntentArgs[typeof intent], read.argConfidence);
    }
  }
}

const SUGGESTION_SIZE_RE = /\b(?:small|light|large|big|mini|single|double|half[- ]size|\d+(?:\.\d+)?\s*(?:kcal|calories?|g|grams?|oz|ounces?|servings?))\b/i;
const SPECIFIC_SUGGESTION_RE = /^\s*(?:(?:please\s+)?(?:suggest|make|give|build)(?:\s+me)?\s+)?(?:a|an)\s+(?!(?:meal|snack|recipe|few|couple)\b)/i;
const suggestionHasWish = (v: IntentResult<"suggest_options">, message: string) =>
  v.args.kind !== "recipe" && ((v.raw.mentions_specific_foods?.noul ?? 0) > UNSURE_FLOOR || (v.raw.mentions_size?.noul ?? 0) > UNSURE_FLOOR || SUGGESTION_SIZE_RE.test(message) || SPECIFIC_SUGGESTION_RE.test(message));
export const minArgumentConfidence = (v: ClassifiedIntentResult) => {
  const c = Object.values(v.argConfidence ?? {});
  return c.length === 0 ? 1 : Math.min(...c);
};
const SHIFT_VERB = /\b(?:(?:push|pull)(?:ing)?(?!\s+days?\b)|mov(?:e|ing)|(?<!\b(?:my|the|a|work|night)\s)shift(?:ing)?|delay|postpone|bump|slide|bring)\b\s*(?:(?:back|forward|up|out)\b\s*)?/i;
/** What ends the words for the thing that moves: how far, in which direction, or why. */
const SHIFT_END = /\b(?:back|forward|later|earlier|sooner|up|out|by|to|until|till|from|for|so|because|since|after|before|and|if|an?|half|about|around|\d+|[a-z]*(?:teen|ty)|one|two|three|five|ten)\b|[.,;:!?]/i;
const MEAL_WORD = /\b(?:meal|breakfast|brunch|lunch|dinner|supper|snack|food|eating)s?\b/i;
const WHOLE_DAY = /^(?:(?:my|the|this|it|them|all|whole|entire|rest|remaining|other|of|today['’]?s|next|daily|current|day['’]?s)\s+)*(?:day|today|schedule|plan|timeline|times?|everything|things|stuff|all|rest)(?:\s+(?:today|else|left|please))*$/i;
const TRAINING_WORD = /\b(?:workout|training|gym|session|lift|run|ride|cardio|yoga|swim|exercise|leg day)s?\b/i, ENDS_IN_TRAINING = new RegExp(`${TRAINING_WORD.source}\\W*$`, "i");
/** "No squats today, give me something else" asks for no meal. */
export const LIFT_WORD = /\b(?:squats?|lunges?|deadlifts?|bench|push[- ]?ups?|pull[- ]?ups?|planks?|dumbbells?|barbells?|kettlebells?|reps|exercises?)\b/i;
/** Or a weight: "I did 100 kg on the bench" is no weigh-in. */
const LIFTED = new RegExp(`${TRAINING_WORD.source}|${LIFT_WORD.source}|\\b(?:lift(?:ed|ing)|bench(?:ed|es|ing)|squatt(?:ed|ing)|deadlift(?:ed|ing)|press(?:ed|es|ing)?|curl(?:ed|s|ing)?|rows?|rowed|sets|ohp|thrusts?|snatch(?:ed)?|clean and jerk|\\d\\s?rm|\\d+\\s?[x×]\\s?\\d+)\\b`, "i");
const WEIGH_WORD = /\b(?:weigh(?:s|ed|ing|[- ]?ins?)?|(?:body ?)?weight|scales?)\b/i;
const ONLY_A_WEIGHT = /^(?:\W|\d|\b(?:log|record|save|add|please|just|ok|okay|hey|i|am|i['’]?m|it['’]?s|is|was|me|at|about|around|up|down|to|now|still|again|today|yesterday|this|morning|evening|tonight|on|(?:mon|tues|wednes|thurs|fri|satur|sun)day|and)\b|(?:kgs?|kilos?|lbs?|pounds?)\b)*$/i;
/** Their own weight, by a word for it or with nothing else in the message. "RDL 90 kg" is for the model to read: that is only slower. */
export const weighsIn = (message: string): boolean => !LIFTED.test(message) && (WEIGH_WORD.test(message) || ONLY_A_WEIGHT.test(message));
const PRONOUN = /^(?:it|that|this|them)$/i, ALL_OF_IT = /\b(?:everything|schedule|timeline|running (?:\S+ ){0,3}late|(?:woke|got|slept|getting) (?:\S+ )?(?:up )?late|i['’]?m late)\b/i;
/** Nothing in it says what moves. */
const BARE = /^(?:\W|\d|\b(?:please|can|could|you|just|ok|okay|hey|now|by|an?|half|one|two|hours?|hrs?|h|min(?:ute)?s?|later|earlier|today|and|then)\b)*$/i;
/** For good, so not for today alone: the model has an action for that. */
const FOR_GOOD = /\b(?:from now on|going forward|by default|from (?:today|tomorrow|next week) on(?:wards?)?|(?:every|each) ?(?:day|morning|evening|night|week|weekday|weekend|(?:mon|tues|wednes|thurs|fri|satur|sun)day)s?|on (?:weekdays|weekends|all days)|(?:all|(?:the )?(?:whole|entire)) week|(?:every|each) time|regularly|all (?:of )?my (?:breakfasts|lunches|dinners|suppers)|daily(?=\W*$)|always|usually|permanent(?:ly)?|for good)\b/i;
const NOT_FOR_GOOD = /\bas (?:always|usual)\b|\bnot (?:for )?(?:every|each|always|good|usually)\b(?: \w+)?/gi;
/** "Push my workout back 30 minutes" is no wish to move the meals. When the words do not say what moves, the model answers: that is only slower. */
export function shiftsMeals(message: string): boolean {
  if (FOR_GOOD.test(message.replace(NOT_FOR_GOOD, ""))) return false;
  const verb = SHIFT_VERB.exec(message), rest = verb ? message.slice(verb.index + verb[0].length) : "", end = SHIFT_END.exec(rest);
  const thing = (end ? rest.slice(0, end.index) : rest).trim(), pronoun = PRONOUN.test(thing);
  if (thing && !pronoun) return WHOLE_DAY.test(thing) || (MEAL_WORD.test(thing) && !ENDS_IN_TRAINING.test(thing));
  if (TRAINING_WORD.test(message)) return !pronoun && MEAL_WORD.test(message);
  return MEAL_WORD.test(message) || ALL_OF_IT.test(message) || BARE.test(verb ? message.slice(0, verb.index) : message);
}
const MANY = "(?:\\d+|one|two|three|four|five|six|seven|eight)", EACH_DAY = "(?:\\s*/\\s*day|\\s+(?:(?:a|per|each|every)\\s+day|everyday|daily(?=\\W*$|[.,;!?]|\\s+(?:and|please|instead|now|from)\\b)|from\\s+(?:now|today|tomorrow)\\s+on(?:wards?)?))\\b";
const MEAL_COUNT = new RegExp([
  `\\bmeals?${EACH_DAY}`, `\\b${MANY}\\s+(?:[a-z]+\\s+){0,2}?meals?\\b(?:\\s+(?:for me|please|in total|now|instead|(?:and|plus)\\s+(?:[a-z\\d]+\\s+){0,2}?snacks?))?${EACH_DAY}`,
  `\\beat(?:ing)?\\s+(?:only\\s+)?(?:once|twice|${MANY}\\s+times)${EACH_DAY}`, `\\b${MANY}\\s+meals?\\s+instead\\s+of\\s+${MANY}\\b`, `\\b(?:plan|schedule)\\s+to\\s+${MANY}\\s+meals?\\b`,
].join("|"), "i"), MEAL_IDEAS = /\b(?:suggest(?:ions?)?|(?<!\b(?:a|any|bad|good|great|no|the|this) )ideas?|(?<!\bno )recipes?|options?(?! (?:for|of|to)\b)|show me(?! (?:the|my|how)\b))\b/i;
/** "I want 5 meals a day" sets the plan. It asks for no five ideas, and "give me 3 meals, I train every day" does. */
export const namesMealCount = (message: string): boolean => MEAL_COUNT.test(message) && !MEAL_IDEAS.test(message);
/** The words say something else than the quick read of them. The model answers then, without that read as a hint. */
export const misread = ({ intent }: Pick<ClassifiedIntentResult, "intent">, message: string): boolean =>
  (intent === "log_weight" && !weighsIn(message)) || (intent === "shift_schedule" && !shiftsMeals(message)) || (intent === "suggest_options" && namesMealCount(message)) || (intent === "show_chart" && bodyChartOf(message) === "unclear");
export function intentFallbackReason(value: ClassifiedIntentResult, message = ""): IntentFallbackReason {
  if (!MECHANICAL_INTENTS.includes(value.intent)) return "clarifying";
  if (value.args.missing?.length) return "missing_arg";
  const threshold = value.intent === "suggest_options" || value.intent === "show_chart" ? FAST_PATH_CONFIDENCE_SUGGEST : FAST_PATH_CONFIDENCE_MUTATING;
  if (value.confidence < threshold || minArgumentConfidence(value) < FAST_PATH_ARGUMENT_CONFIDENCE) return "below_threshold";
  if (misread(value, message)) return "clarifying";
  return value.intent === "suggest_options" && (LIFT_WORD.test(message) || suggestionHasWish(value, message)) ? "clarifying" : "none";
}
export const isFastPathEligible = (value: ClassifiedIntentResult, message = "") => intentFallbackReason(value, message) === "none";
export function hintLine(value: ClassifiedIntentResult): string {
  const detail = Object.entries(value.args).map(([k, v]) => `${k}=${Array.isArray(v) ? v.join("|") : String(v)}`);
  return `Likely intent: ${value.intent} (${value.confidence.toFixed(2)})${detail.length ? `, ${detail.join(", ")}` : ""}.`;
}
