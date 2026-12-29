import type { CoachAction, CoachActionInput } from "@/lib/coach/actions";
import { catalogFoodNames, foodNameKey, spellings } from "@/lib/coach/food-names";

const SAYS_LOGGED = /\blogged\b/i, BULLET = /^(?:[-*•]|\d{1,2}[.)])\s/, SAYS_ASSUMED = /\b(?:assum\w*|estimat\w*|guess\w*|counted|took|used|went with)\b/i;
const GRAMS = String.raw`(?:(?:about|around|roughly|approximately|approx\.?)\s+|~\s*)?\d+(?:[.,]\d+)?\s*(?:g|grams?)\b(?!\s+(?:of\s+)?(?:protein|carb|fat|fib|sugar|salt))`;
/** Other words for the log. They count only in a sentence that says nothing else, or that states grams. */
const SAYS_KEPT = /\b(?:added|recorded|entered|tracked|saved|noted)\b|\b(?:your|the|today['’]s) (?:food )?(?:log|diary)\b/i, STATES_GRAMS = new RegExp(GRAMS, "i");
/** With those words, a sentence about a plan, a list or a total is not about this log. */
const ELSEWHERE = /\b(?:plan|list|tomorrow|totals?|shows?|so far)\b/i;
/** In brackets after a food, these say the amount that the model did not know. Anything else in them stays. */
const AMOUNT_NOTE = new RegExp(String.raw`^\s*(?:${GRAMS}(?:\s+(?:cooked|raw|dry))?|(?:about\s+)?\d+\s*(?:kcal|calories))\s*$`, "i");
/** Between sentences and between lines, but not after "approx." or the number of a list. */
const GAPS = /((?<=[.!?])(?<!\b(?:dr|mr|mrs|st|mt|approx|oz)\.|(?:^|\n)\s*\d{1,2}\.)\s+|\s*\n\s*)/i;
/** Words that say nothing but the log itself, beside the names of its foods. Energy and macros belong to an amount that the model did not know. */
const LOG_WORDS = new Set(`a an the my your some another one two three four five six half of about around roughly approximately approx for as at to in with and plus also then
  g gram grams oz ounce ounces ml cup cups tbsp tablespoon tablespoons tsp teaspoon teaspoons slice slices piece pieces bowl plate glass can handful
  serving servings portion portions usual typical standard normal regular cooked small medium large meal breakfast lunch dinner snack today tonight morning am pm
  kcal calories protein carbs fat i ve have it is that just now got done ok okay sure logged added recorded entered tracked saved noted log diary`.split(/\s+/));
/** A figure for the energy of what was eaten rests on the amount that the model did not know. What is left of the day is another matter. */
const ENERGY = /\d[\d.,]*[\s-]*(?:kcal|calories?)\b/i, ABOUT_IT = /^(?:(?:so|and)\s+)?(?:that|it|this|about|around|roughly|\d)/i, BUDGET = /\b(?:left|remaining|today|totals?|target)\b/i;
const wordsOf = (text: string) => foodNameKey(text).split(/[ '-]+/).filter(Boolean);
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The model does not know the amount of a food that it logs without grams, so what the reply says about the log comes from the log.
 * A sentence that says nothing else is replaced. In another one, only the grams of these foods go, and the log follows it.
 */
export function withLoggedAmounts(text: string, sent: readonly CoachActionInput[], actions: readonly CoachAction[]): string {
  const asked = sent.flatMap((a) => (a.kind === "log_meal" ? a.items : [])), logged = actions.flatMap((a) => (a.kind === "log_meal" ? a.items : []));
  if (logged.length === 0 || asked.every((item) => item.grams !== undefined)) return text;
  const log = `Logged ${logged.map((item) => `${item.grams} g ${item.name}`).join(" and ")}.`;
  // A dish goes by its title too: "BLT".
  const titles = actions.flatMap((a) => (a.kind === "log_meal" && a.title ? [a.title] : []));
  const names = [...logged.map((item) => item.name), ...titles].flatMap(catalogFoodNames);
  /** "Greek yogurt" is also "yogurt". */
  const short = names.flatMap((name) => wordsOf(name.split(",")[0]).slice(-1));
  const known = new Set(names.flatMap(wordsOf).flatMap(spellings)), heads = new Set(short.flatMap(spellings));
  const anyName = [...new Set([...names.flatMap((name) => [name.toLowerCase(), foodNameKey(name)]), ...short].flatMap(spellings))]
    .sort((a, b) => b.length - a.length).map(escaped).join("|");
  const withoutGrams = (part: string) => part
    .replace(new RegExp(String.raw`${GRAMS}\s+(?:of\s+)?(?=(?:(?!and\b|with\b|plus\b)[\p{L}-]+\s+){0,3}(?:${anyName})(?!\p{L}))`, "giu"), "")
    .replace(new RegExp(String.raw`(?<=(?<!\p{L})(?:${anyName}))\s*\(([^()]*)\)`, "giu"), (all, inside: string) => {
      if (!STATES_GRAMS.test(inside)) return all;
      const kept = inside.split(/;|,(?!\d)/).filter((note) => !AMOUNT_NOTE.test(note)).join(",").trim();
      return kept ? ` (${kept})` : "";
    })
    .replace(new RegExp(String.raw`(?<=(?<!\p{L})(?:${anyName})),\s*${GRAMS}(?=\s*(?:[,.;:!]|$|(?:and|for|at|to)\b))`, "giu"), "");
  const withoutGuess = (part: string) => part.replace(new RegExp(String.raw`(?:\ban?\s+)?${GRAMS}(?:\s+(?:serving|portion)\b)?(?:(\s+(?:of\s+)?(?=(?:${anyName})(?!\p{L})))|(?=\s*(?:[,.;:!?)—–]|$|(?:of\s+(?:it|that)|for|in|as|since|because|so|and|but|if|(?:cooked|raw)(?=\s*(?:[,.;:!?]|$)))\b)))`, "giu"),
    (_all, food?: string) => (food ? "a usual serving of " : "a usual serving"));
  const parts = text.split(GAPS); // The odd ones are the gaps.
  let said = false, last = -2;
  for (let i = 0; i < parts.length; i += 2) {
    const part = parts[i], words = wordsOf(part), named = words.some((word) => heads.has(word)), next = last === i - 2 && said;
    const plain = words.every((word) => /^\d+(?:g|ml|oz)?$/.test(word) || LOG_WORDS.has(word) || known.has(word));
    if (part.endsWith("?")) continue;
    const stated = STATES_GRAMS.test(part), claims = SAYS_LOGGED.test(part) || (SAYS_KEPT.test(part) && (plain || (stated && !ELSEWHERE.test(part))));
    if (plain && (claims ? named || stated || (SAYS_LOGGED.test(part) && !/\d/.test(part)) : next && named && BULLET.test(part))) {
      if (said && i > 0) parts[i - 1] = "";
      parts[i] = said ? "" : log;
    } else if (named && claims) {
      const kept = withoutGrams(part);
      if (ENERGY.test(kept)) parts[i] = said ? "" : log;
      else parts[i] = said ? kept : `${kept.replace(/[\s:,;]+$/, "").replace(/(?<![.!])$/, ".")} ${log}`;
    } else if (said && ENERGY.test(part) && (named || ABOUT_IT.test(part)) && !BUDGET.test(part)) {
      parts[i - 1] = parts[i] = "";
    } else {
      if (next && SAYS_ASSUMED.test(part)) parts[i] = withoutGuess(part);
      continue;
    }
    said = true; last = i;
  }
  return parts.join("");
}
