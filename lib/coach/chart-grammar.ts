export const TREND_MIN_DAYS = 7;
export const TREND_MAX_DAYS = 90;
export const OPEN_TREND_DAYS = 14;

export const COUNT_WORDS: Readonly<Record<string, number>> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, twenty: 20, thirty: 30,
  sixty: 60, ninety: 90,
};
const SPAN_UNIT_DAYS: Readonly<Record<string, number>> = { day: 1, week: 7, fortnight: 14, month: 30 };
export const COUNT = `(?:\\d{1,3}|${Object.keys(COUNT_WORDS).join("|")})`;
const UNIT = "(?:days?|weeks?|fortnights?|months?)";

export const clampTrendDays = (days: number | null | undefined, fallback: number) =>
  typeof days !== "number" || !Number.isFinite(days) ? fallback
    : Math.min(TREND_MAX_DAYS, Math.max(TREND_MIN_DAYS, Math.round(days)));

/** Widest unclamped day span named in `message`, or null when none. */
export function chartSpanDays(message: string): number | null {
  const spans: number[] = [];
  for (const [, rawCount, rawUnit] of message.matchAll(new RegExp(`\\b(${COUNT})\\s+(day|week|fortnight|month)s?\\b`, "gi"))) {
    const raw = rawCount.toLowerCase(), unit = rawUnit.toLowerCase();
    if (unit === "day" && (raw === "a" || raw === "an")) continue; // rate ("protein a day"), not window
    const count = /^\d+$/.test(raw) ? Number(raw) : COUNT_WORDS[raw];
    if (count > 0) spans.push(count * SPAN_UNIT_DAYS[unit]);
  }
  for (const [, unit] of message.matchAll(/\b(?:this|last|past|the)\s+(week|fortnight|month)\b/gi)) {
    spans.push(SPAN_UNIT_DAYS[unit.toLowerCase()]);
  }
  if (/\b(?:last|past)\s+day\b/i.test(message)) spans.push(1);
  return spans.length > 0 ? Math.max(...spans) : null;
}

export const isThisWeekOnly = (message: string) =>
  /\bthis week\b/i.test(message) && chartSpanDays(message.replace(/\bthis week\b/gi, "")) === null;

const NOT_THE_MACRO = /\bbody[- ]?fat\b|\bfat[- ]?(?:loss|burn(?:ing)?|percent(?:age)?|mass)\b|\blos(?:e|ing) fat\b|\bburn(?:ing)? fat\b/gi;
const MACRO_WORD = /\b(?:macros?|protein|carbs?|carbohydrates?|fats?)\b/i;
const macroText = (message: string) => message.replace(NOT_THE_MACRO, " ");
export const mentionsMacro = (message: string) => MACRO_WORD.test(macroText(message));

export function focusMacro(message: string): "protein" | "carbs" | "fat" | undefined {
  const text = macroText(message);
  const named = ([
    ["protein", /\bprotein\b/i], ["carbs", /\bcarbs?\b|\bcarbohydrates?\b/i], ["fat", /\bfats?\b/i],
  ] as const).filter(([, re]) => re.test(text)).map(([key]) => key);
  return named.length === 1 ? named[0] : undefined;
}

const BODY_SUBJECTS = [
  ["sleep_trend", /\b(?:sleep|slept|sleeping)\b/i], ["steps_trend", /\bsteps?\b/i], ["water_trend", /\b(?:water|hydration)\b/i],
  ["training_trend", /\b(?:training|trained|workouts?|(?:weight|strength)[- ]?(?:training|lifting)|lifting)\b/i],
] as const;
const OTHER_SUBJECT = /\b(?:weight|weigh[- ]?ins?|body mass|calories|calorie|kcal)\b/i;
const ONE_DAY = /\b(?:today|tonight|yesterday|tomorrow)\b/i, AS_CHART = /\b(?:chart|graph|trend|minutes|hours)\b/i;
/** The one chart of sleep, steps, water or training that these words name. "unclear" goes to the coach: two measures, one day only,
 *  or "show my training this week", which can be the plan as well. */
export function bodyChartOf(message: string): (typeof BODY_SUBJECTS)[number][0] | "unclear" | null {
  const named = BODY_SUBJECTS.filter(([, re]) => re.test(message)), rest = message.replace(/\bweight[- ]?(?:training|lifting)\b/gi, " ");
  if (!named.length) return null;
  const chart = named[0][0], plan = chart === "training_trend" && (!AS_CHART.test(message) || /\b(?:plans?|program|routines?|schedule)\b/i.test(message));
  return named.length > 1 || mentionsMacro(message) || OTHER_SUBJECT.test(rest) || ONE_DAY.test(message) || plan ? "unclear" : chart;
}

export const OVER_TIME = /\b(?:trends?|over time|lately|recently|by day|each day|daily|per day)\b|\bhow (?:has|have|is|are)\b.*\bbeen\b/i;
const SPAN = `(?:(?:over|for|in|during|from) )?(?:the )?(?:(?:this|last|past) (?:${COUNT} )?|${COUNT} )${UNIT}`;
const TREND_WINDOW = `(?:${SPAN}|lately|recently|over time|by day|each day|daily|per day)`;
const SUBJECT = "(?:my )?(?:macros?|protein|carbs?|carbohydrates?|fats?|calories|calorie|kcal)(?: intake)?";
const NUTRITION_TREND: readonly RegExp[] = [
  new RegExp(`^(?:show|chart|graph) (?:me )?${SUBJECT}(?: trend| chart)?(?: ${TREND_WINDOW}| (?:trend|chart))$`),
  new RegExp(`^${SUBJECT}(?: trend| chart)?(?: ${TREND_WINDOW}| (?:trend|chart))$`),
  new RegExp(`^how (?:has|have|is|are) ${SUBJECT} been(?: doing)?(?: ${TREND_WINDOW})?$`),
];
export const isNutritionTrendCommand = (message: string) => NUTRITION_TREND.some((form) => form.test(message));
const BODY_TREND = new RegExp(`^(?:show|chart|graph) (?:me )?(?:my )?(?:sleep|steps|water|training|workouts)(?: trend| chart)?(?: ${TREND_WINDOW})?$`);
/** Names a measure and a window, and nothing about how it went. */
export const isBodyTrendCommand = (message: string) => BODY_TREND.test(message);
