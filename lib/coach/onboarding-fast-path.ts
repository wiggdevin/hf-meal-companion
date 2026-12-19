// Pure banded regex fast path over an utterance already cleared by onboarding-safety.ts.
import { ONBOARDING_ACTIVITIES, ONBOARDING_COOKING_EFFORTS, ONBOARDING_GOALS, type OnboardingAnswerKey, type OnboardingFacts } from "@/lib/coach/ui-blocks";
import { extractPlanFastPath, withoutPlanSpans } from "@/lib/coach/onboarding-fast-path-plan";

export const HIGH_CONFIDENCE = 0.9, GHOST_CONFIDENCE = 0.6;
export type FastPathFacts = Partial<OnboardingFacts> & { confidence: Partial<Record<OnboardingAnswerKey, number>> };

const normalize = (t: string) => String(t).toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim();
const asGlobal = (p: RegExp, ci = false) => {
  const f = p.flags.includes("g") ? p.flags : `${p.flags}g`;
  return new RegExp(p.source, ci && !f.includes("i") ? `${f}i` : f);
};
const NEGATION_WORD = /\b(not|never|no|n't|dont|don't|doesnt|doesn't|isnt|isn't|arent|aren't|wasnt|wasn't)\b/;
function isNegated(norm: string, matchIndex: number): boolean {
  let start = Math.max(0, matchIndex - 24);
  for (let i = matchIndex - 1; i >= start; i -= 1) if (/[.,;!?]/.test(norm[i])) { start = i + 1; break; }
  return NEGATION_WORD.test(norm.slice(start, matchIndex));
}
const firstUnnegated = (norm: string, pattern: RegExp) => {
  for (const m of norm.matchAll(asGlobal(pattern))) if (!isNegated(norm, m.index)) return m;
  return null;
};

const FEET_INCHES = /\b(\d)\s*(?:'|feet|foot|ft\.?)\s*(\d{1,2})?\s*(?:"|''|in\.?|inches?)?\b/;
const HEIGHT_CM = /\b(\d{2,3}(?:\.\d+)?)\s*cm\b/, HEIGHT_BARE = /\b(\d{2,3})\b(?=[^.?!]*\btall\b)|\btall\b[^.?!]*\b(\d{2,3})\b/;
const WEIGHT_KG = /\b(\d{2,3}(?:\.\d+)?)\s*(?:kgs?|kilograms?)\b/, WEIGHT_LB = /\b(\d{2,3}(?:\.\d+)?)\s*(?:lbs?|pounds?)\b/;
const WEIGHT_BARE = /\bweigh(?:s|ed|ing)?\b[^.?!]*?\b(\d{2,3}(?:\.\d+)?)\b|\b(\d{2,3}(?:\.\d+)?)\b[^.?!]*?\bweight\b/;
const AGE_WITH_UNIT = /\b(\d{1,2})[\s-]*(?:years?[\s-]*old\b|yo\b|y\.o\.)/, BORN_YEAR = /\bborn\s*(?:in|on)?\s*(\d{4})\b/;
const BARE_YEAR = /\b(19[0-9]{2}|20[0-4][0-9])\b/, BARE_AGE = /\bi'?m\s+(\d{1,2})\b|\bi\s+am\s+(\d{1,2})\b/;
const LB_PER_KG = 0.45359237, round1 = (n: number) => Math.round(n * 10) / 10;

const inRange = (raw: string | undefined, min: number, max: number, map = (v: number) => v) => {
  const v = Number(raw); return v >= min && v <= max ? map(v) : null;
};
const pickNumeric = (norm: string, specs: readonly [RegExp, number, (m: RegExpExecArray) => number | null][]): [number, number] | null => {
  for (const [p, conf, parse] of specs) { const m = p.exec(norm), v = m ? parse(m) : null; if (v !== null) return [v, conf]; }
  return null;
};
const matchFirst = <T extends string>(norm: string, table: readonly [T, RegExp][], unnegated = false): T | undefined =>
  table.find(([, p]) => (unnegated ? firstUnnegated(norm, p) : p.test(norm)))?.[0];

// Specific phrases precede general ones ("recomp" before "lose", "lightly active" before "active").
const GOAL_PATTERNS: readonly [(typeof ONBOARDING_GOALS)[number], RegExp][] = [
  ["recomp", /\brecomp(?:osition)?\b/], ["recomp", /\b(lose|drop|cut).{0,20}\band\b.{0,20}(build|gain).{0,10}muscle\b/],
  ["recomp", /\bboth\b.{0,20}(lose|muscle)|\brecomposition\b/],
  ["lose_fat", /\b(lose|losing|drop|dropping|cut|cutting|shed)\s*(?:some\s*)?(?:body\s*)?(?:fat|weight)\b/],
  ["lose_fat", /\b(?:lose|losing|drop|dropping|shed|shedding)\s+(?:about |around |like |another )?\d{1,3}(?:\.\d+)?\s*(?:lbs?|pounds?|kgs?|kilos?|kilograms?)\b/],
  ["gain_muscle", /\b(build|building|gain|gaining|add|adding|pack(?:ing)? on)\s*(?:some\s*)?(?:lean\s*)?muscle\b/],
  ["maintain", /\bmaintain\b|\bkeep what i have\b|\bkeep my weight\b|\bstay (?:the same|where i am)\b/],
];
const SEX_DECLINE_PATTERNS: readonly RegExp[] = [
  /\bprefer not to say\b/, /\brather not say\b/, /\bi'?d rather not (?:say|answer)\b/, /\bskip (?:that|this) one\b/, /\bnot (?:going to|gonna) say\b/,
];
const SEX_PATTERNS: readonly ["male" | "female", RegExp][] = [["male", /\b(male|man|guy)\b/], ["female", /\b(female|woman|girl)\b/]];
const ACTIVITY_PATTERNS: readonly [(typeof ONBOARDING_ACTIVITIES)[number], RegExp][] = [
  ["sedentary", /\bsedentary\b|\bmostly sitting\b|\bdesk job\b/], ["very_active", /\bvery active\b|\btrain(?:ing)? (?:hard|a lot|twice a day)\b/],
  ["light", /\blight(?:ly)? active\b|\bsome days\b/], ["moderate", /\bmoderate(?:ly)? active\b/], ["active", /\bactive\b|\bon my feet\b/],
];
const COOKING_PATTERNS: readonly [(typeof ONBOARDING_COOKING_EFFORTS)[number], RegExp][] = [
  ["none", /\b(don'?t|do not|never|can'?t|cannot) cook\b|\bno cooking\b/],
  ["full", /\blove (?:to )?cook\b|\bcook (?:a lot|every ?day|from scratch)\b/],
  ["minimal", /\bquick (?:cooking|meals?)\b|\bsimple cooking\b|\bminimal cooking\b/],
];

export function extractFastPath(text: string, now: Date = new Date()): FastPathFacts {
  if (typeof text !== "string" || !text.trim()) return { confidence: {} };
  const full = normalize(text), { confidence: planConf, ...planFacts } = extractPlanFastPath(full);
  const out: FastPathFacts = { ...planFacts, confidence: { ...planConf } };
  // Strip plan spans so goal weights ("lose 30 pounds") are never read as current weight.
  const norm = withoutPlanSpans(full), yearNow = now.getUTCFullYear();
  const set = <K extends OnboardingAnswerKey>(k: K, pair: [NonNullable<OnboardingFacts[K]>, number] | null) => {
    if (pair) { out[k] = pair[0]; out.confidence[k] = pair[1]; }
  };
  set("heightCm", pickNumeric(norm, [
    [FEET_INCHES, HIGH_CONFIDENCE, (m) => { const f = Number(m[1]), i = m[2] ? Number(m[2]) : 0; return f >= 3 && f <= 7 && i < 12 ? round1((f * 12 + i) * 2.54) : null; }],
    [HEIGHT_CM, HIGH_CONFIDENCE, (m) => inRange(m[1], 120, 230)], [HEIGHT_BARE, GHOST_CONFIDENCE, (m) => inRange(m[1] ?? m[2], 120, 230)],
  ]));
  set("weightKg", pickNumeric(norm, [
    [WEIGHT_KG, HIGH_CONFIDENCE, (m) => inRange(m[1], 20, 300)],
    [WEIGHT_LB, HIGH_CONFIDENCE, (m) => inRange(m[1], 40, 660, (v) => round1(v * LB_PER_KG))],
    [WEIGHT_BARE, GHOST_CONFIDENCE, (m) => inRange(m[1] ?? m[2], 40, 400, (v) => round1(v * LB_PER_KG))],
  ]));
  set("birthYear", pickNumeric(norm, [
    [AGE_WITH_UNIT, HIGH_CONFIDENCE, (m) => inRange(m[1], 13, 100, (a) => yearNow - a)], [BORN_YEAR, HIGH_CONFIDENCE, (m) => inRange(m[1], 1900, yearNow)],
    [BARE_AGE, GHOST_CONFIDENCE, (m) => inRange(m[1] ?? m[2], 13, 100, (a) => yearNow - a)], [BARE_YEAR, GHOST_CONFIDENCE, (m) => inRange(m[1], 1900, yearNow)],
  ]));
  const goal = matchFirst(full, GOAL_PATTERNS, true);
  if (goal) set("goal", [goal, HIGH_CONFIDENCE]);
  const sex = matchFirst(full, SEX_PATTERNS, true) ?? (SEX_DECLINE_PATTERNS.some((p) => p.test(full)) ? "unspecified" : undefined);
  if (sex) set("sex", [sex, HIGH_CONFIDENCE]);
  const activity = matchFirst(full, ACTIVITY_PATTERNS);
  if (activity) set("activity", [activity, GHOST_CONFIDENCE]);
  const effort = matchFirst(full, COOKING_PATTERNS);
  if (effort) set("cookingEffort", [effort, GHOST_CONFIDENCE]);
  return out;
}

const SEX_SOURCES = [...SEX_PATTERNS.map(([, p]) => p), ...SEX_DECLINE_PATTERNS];
const REDACT_PATTERNS: readonly RegExp[] = [AGE_WITH_UNIT, BORN_YEAR, BARE_YEAR, BARE_AGE, ...SEX_SOURCES];
const LEAKY_DIET_FLAG = new RegExp(`\\d|${SEX_SOURCES.map((p) => p.source).join("|")}`, "i");

export const redactAgeAndSex = (text: string): string =>
  typeof text !== "string" ? "" : REDACT_PATTERNS.reduce((out, p) => out.replace(asGlobal(p, true), " "), text).replace(/\s+/g, " ").trim();
export function sanitizeDietFlags(flags: readonly string[] | undefined): string[] | undefined {
  if (flags === undefined) return undefined;
  const cleaned = flags.filter((f) => !LEAKY_DIET_FLAG.test(f));
  return cleaned.length ? cleaned : undefined;
}
