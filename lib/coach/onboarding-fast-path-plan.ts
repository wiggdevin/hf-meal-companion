// Zero-model regex readers for onboarding plan answers (never sent to the model schema).
export const PLAN_HIGH = 0.9;
export const PLAN_GHOST = 0.6;
export type PlanFastPathFacts = {
  trainingWeekdays?: number[]; mealsPerDay?: number; firstMealTime?: string;
  requestedPaceLbPerWeek?: number; targetWeightKg?: number;
  confidence: Partial<Record<"trainingWeekdays" | "mealsPerDay" | "firstMealTime" | "requestedPaceLbPerWeek" | "targetWeightKg", number>>;
};

const KG_PER_LB = 0.45359237;
const NUMBER_WORDS: Readonly<Record<string, number>> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, half: 0.5 };
const NEGATION = /\b(?:not|never|no|don'?t|do not|doesn'?t|can'?t|won'?t)\b[^.,;!?]{0,20}$/;
const negatedBefore = (norm: string, index: number) => NEGATION.test(norm.slice(Math.max(0, index - 30), index));
const isKg = (unit: string | undefined) => !!unit && /^k/.test(unit);
const round1 = (n: number) => Math.round(n * 10) / 10;

const DAY_WORDS: readonly [number, RegExp][] = [
  [0, /^sun(?:day)?s?$/], [1, /^mon(?:day)?s?$/], [2, /^tue(?:s|sday)?s?$/], [3, /^wed(?:s|nesday)?s?$/],
  [4, /^thu(?:r|rs|rsday)?s?$/], [5, /^fri(?:day)?s?$/], [6, /^sat(?:urday)?s?$/],
];
const DAY_TOKEN = String.raw`(?:sun(?:day)?|mon(?:day)?|tue(?:s|sday)?|wed(?:s|nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?)s?`;
const TRAINING_VERB = /\b(?:lift(?:ing)?|train(?:ing)?|work(?:ing)? ?out|workouts?|gym|exercis\w*|run(?:ning)?|cardio|yoga|pilates|crossfit|spin|swim(?:ming)?|cycle|cycling|class(?:es)?|practice)\b/;
const NO_TRAINING = /\b(?:don'?t|do not|never|not)\s+(?:currently\s+|really\s+)?(?:work ?out|exercise|train|lift|go to the gym)\b/;
const MEALS_PER_DAY = /\b([2-6]|two|three|four|five|six)\s+(?:meals?|times)\s+(?:a|per|each)\s+day\b/;
const MEALS_BARE = /\b([2-6]|two|three|four|five|six)\s+meals\b/;
const FIRST_MEAL = /\b(?:breakfast|first meal|eat first|first eat|start eating|first thing i eat|first bite)\b[^.?!]{0,25}?\b(?:at|around|by|about|near)\s+(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)?(?![\d:])/;
export const PACE_SPAN = /\b(\d+(?:\.\d+)?|half a|half|a|an|one|two|three)\s*(lbs?|pounds?|kgs?|kilos?|kilograms?)\s*(?:a|per|each|every)\s*week\b/;
export const TARGET_SPAN = /\b(?:get(?:ting)? (?:down |back |up )?to|reach|goal(?: weight)?(?: is| of)?|target(?: weight)?(?: is| of)?|down to|up to)\s+(?:about |around )?(\d{2,3}(?:\.\d+)?)\s*(lbs?|pounds?|kgs?|kilos?|kilograms?)?\b/;
export const CHANGE_SPAN = /\b(?:lose|losing|drop|dropping|shed|gain|gaining|put on|cut)\s+(?:about |around |like |another )?\d{1,3}(?:\.\d+)?\s*(?:lbs?|pounds?|kgs?|kilos?|kilograms?)\b/;

const dayOf = (word: string) => DAY_WORDS.find(([, p]) => p.test(word))?.[0] ?? null;
const affirmed = (clause: string, pattern: RegExp) =>
  [...clause.matchAll(new RegExp(pattern.source, "g"))].some((m) => !negatedBefore(clause, m.index));
function range(from: number, to: number): number[] {
  const out: number[] = [];
  for (let day = from; ; day = (day + 1) % 7) { out.push(day); if (day === to || out.length === 7) return out; }
}

function extractWeekdays(norm: string, out: PlanFastPathFacts): void {
  const days = new Set<number>();
  for (const clause of norm.split(/[.;!?]/)) {
    if (!TRAINING_VERB.test(clause)) continue;
    if (affirmed(clause, /\bevery ?day\b|\bdaily\b|\b7 days a week\b/)) range(0, 6).forEach((d) => days.add(d));
    if (affirmed(clause, /\bweekdays\b/)) range(1, 5).forEach((d) => days.add(d));
    if (affirmed(clause, /\bweekends?\b/)) [0, 6].forEach((d) => days.add(d));
    for (const m of clause.matchAll(new RegExp(String.raw`\b(${DAY_TOKEN})\s*(?:-|–|to|through|thru)\s*(${DAY_TOKEN})\b`, "g"))) {
      const from = dayOf(m[1]), to = dayOf(m[2]);
      if (from !== null && to !== null) range(from, to).forEach((d) => days.add(d));
    }
    for (const m of clause.matchAll(new RegExp(String.raw`\b${DAY_TOKEN}\b`, "g"))) {
      const day = negatedBefore(clause, m.index) ? null : dayOf(m[0]);
      if (day !== null) days.add(day);
    }
  }
  if (days.size > 0) { out.trainingWeekdays = [...days].sort((a, b) => a - b); out.confidence.trainingWeekdays = PLAN_HIGH; }
  else if (NO_TRAINING.test(norm)) { out.trainingWeekdays = []; out.confidence.trainingWeekdays = PLAN_HIGH; }
}

export function extractPlanFastPath(norm: string): PlanFastPathFacts {
  const out: PlanFastPathFacts = { confidence: {} };
  if (typeof norm !== "string" || !norm.length) return out;
  extractWeekdays(norm, out);

  const anchored = MEALS_PER_DAY.exec(norm);
  const meals = anchored ?? MEALS_BARE.exec(norm);
  if (meals && !negatedBefore(norm, meals.index)) {
    const value = /^\d$/.test(meals[1]) ? Number(meals[1]) : NUMBER_WORDS[meals[1]];
    if (Number.isInteger(value) && value >= 2 && value <= 6) {
      out.mealsPerDay = value; out.confidence.mealsPerDay = anchored ? PLAN_HIGH : PLAN_GHOST;
    }
  }
  const first = FIRST_MEAL.exec(norm);
  if (first) {
    let hour = Number(first[1]);
    const minute = first[2] === undefined ? 0 : Number(first[2]);
    const meridiem = first[3]?.replace(/\./g, "");
    if (hour <= 23 && minute <= 59) {
      if (meridiem === "pm" && hour < 12) hour += 12;
      if (meridiem === "am" && hour === 12) hour = 0;
      if (!meridiem && hour >= 1 && hour <= 4) hour += 12;
      out.firstMealTime = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
      out.confidence.firstMealTime = meridiem || first[2] !== undefined ? PLAN_HIGH : PLAN_GHOST;
    }
  }
  const pace = PACE_SPAN.exec(norm);
  if (pace && !negatedBefore(norm, pace.index)) {
    const raw = pace[1].replace(/\s+a$/, "");
    const amount = /^\d/.test(raw) ? Number(raw) : NUMBER_WORDS[raw];
    if (Number.isFinite(amount) && amount > 0 && amount <= 5) {
      out.requestedPaceLbPerWeek = round1(isKg(pace[2]) ? amount / KG_PER_LB : amount);
      out.confidence.requestedPaceLbPerWeek = PLAN_HIGH;
    }
  }
  const target = TARGET_SPAN.exec(norm);
  if (target && !negatedBefore(norm, target.index)) {
    const value = Number(target[1]);
    const kg = isKg(target[2]) ? value : value * KG_PER_LB;
    if (kg >= 30 && kg <= 300) { out.targetWeightKg = round1(kg); out.confidence.targetWeightKg = target[2] ? PLAN_HIGH : PLAN_GHOST; }
  }
  return out;
}

export function withoutPlanSpans(norm: string): string {
  return [PACE_SPAN, TARGET_SPAN, CHANGE_SPAN].reduce((out, p) => out.replace(new RegExp(p.source, "g"), " "), norm);
}
