/**
 * The next step when a request to log a dish is held because the dish could not be checked: the name of the dish
 * as the person typed it, for the app's own food search. Nothing here logs, clears a food or uses model text.
 */
import { tellsIllness } from "@/lib/coach/rule-told";
import { textNames, withCrustaceanAllowance } from "@/lib/policy/allergens";

const ASK = /(?:^|[.!?,;\n]\s*|\b(?:please|pls|can you|could you|would you|will you|and)\s+)(?:please\s+)?(?:log|track|record)\s+/gi;
const ATE = /\bi(?:['’]m| am)?\s+(?:about to (?:have|eat)|going to (?:have|eat)|gonna (?:have|eat)|having|eating|just (?:had|ate)|had|ate)\s+/gi;
/** The verb, not "my log". */
const ASKS_TO_LOG = /(?<!\b(?:my|the|a|your|food)\s+)\b(?:log|track|record)\b/i;
/** Told not to, asked about the past record, or for another day: the search would log on today. */
const NOT_NOW = /\b(?:don['’]?t|do not|never|not)\b[^.!?]*\b(?:log|track|record)|\b(?:did|have) i (?:log|track|record)|\bno need\b|\b(?:yesterday|tomorrow|last (?:night|week)|(?:mon|tues|wednes|thurs|fri|satur|sun)day|days? ago|the other day)\b/i;
const END = /[.!?,;:\n]|\s+(?:for|as|to|at|in)\s+(?:my\s+|a\s+)?(?:breakfast|brunch|lunch|dinner|supper|snack|log|diary|meal)\b|\s+(?:today|tonight|this (?:morning|afternoon|evening)|just now|right now|please|pls|thanks|for me|if you can|(?:and|then) (?:log|track|record)|(?:can|could|would|will) you)\b/i;
const LEAD = /^(?:(?:some|a|an|my|the)\s+|\d+(?:\.\d+)?\s*(?:g|grams?|oz|ml|x)?\s+(?:of\s+)?|(?:bowl|cup|plate|slice|glass(?:e)?|serving|handful|piece)s?\s+of\s+)/i;
const NO_DISH = /^(?:that|it|this|these|those|them|one|same|what|how|something|anything|everything|food|meal|breakfast|brunch|lunch|dinner|supper|snack|weight|water|workout|walk|run|steps|reminder|kg|lbs?|nothing|medications?|meds|pills?|sleep|blood (?:pressure|sugar|glucose)|periods?)\b/i;
/** "A 30 minute run", "45 minutes of yoga" and "5 km" are no dish. */
const MEASURED = /\b\d+(?:[.,]\d+)?[\s-]*(?:min(?:ute)?s?|h(?:ou)?rs?|km|kilomet(?:er|re)s?|miles?|steps)\b/i;
/** After a comma only the ask may go on. Anything else may be a second food. */
const LISTS_ON = /^,(?!\s*(?:(?:please|pls|thanks|thank you|log|track|record|can|could|would|will|for|today|tonight|if)\b|$))/i;
/** A condition told now is not saved yet. */
const CONDITION = /\b(?:c(?:o)?eliac|pregnan\w*|breast[- ]?feeding|nursing|diabet\w*|kidney(?! beans?)|renal|hypertension|high blood pressure)\b/i;

function dishIn(rest: string): string | null {
  const head = rest.split(END)[0];
  if (LISTS_ON.test(rest.slice(head.length)) || MEASURED.test(head)) return null;
  let dish = head.trim();
  while (LEAD.test(dish)) dish = dish.replace(LEAD, "");
  dish = dish.replace(/\s+/g, " ");
  const oneName = /\p{L}/u.test(dish) && /^[\p{L}\p{M}\p{N} '’%()-]+$/u.test(dish) && !/\band\b/i.test(dish);
  return oneName && !NO_DISH.test(dish) && dish.length <= 60 && dish.split(" ").length <= 6 ? dish : null;
}

export function typedDish(message: string): string | null {
  if (!ASKS_TO_LOG.test(message) || NOT_NOW.test(message)) return null;
  for (const pattern of [ASK, ATE]) {
    for (const match of message.matchAll(pattern)) {
      const dish = dishIn(message.slice(match.index + match[0].length));
      if (dish) return dish;
    }
  }
  return null;
}

/** An illness, an allergy or a condition that they tell of now is in none of the saved rules. */
export const tellsHealth = (message: string): boolean => tellsIllness(message.toLowerCase()) || CONDITION.test(message);
/** The whole message is read, as "overnight oats for breakfast with peanuts" names the peanuts after the dish. */
export const namesOwnAllergen = (message: string, allergens: readonly string[]): boolean =>
  withCrustaceanAllowance(allergens).some((key) => textNames(key, message));

/** Only for a hold that says "could not check". A rule that matched (allergy, condition, pregnancy) gets no step. */
export function heldLogDish(
  message: string, held: { reasons: readonly string[]; incomplete: boolean }, allergens: readonly string[],
): string | null {
  const unchecked = held.reasons.length > 0 && held.reasons.every((r) => r === "unverified" || r === "unchecked_id");
  if (!unchecked || held.incomplete || tellsHealth(message)) return null;
  const dish = typedDish(message);
  return dish && !namesOwnAllergen(message, allergens) ? dish : null;
}
