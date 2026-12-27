// The foods that a person named as their own: eaten, about to be eaten, to be logged, or to be counted. A reply can name these without a proven verdict,
// as long as it says so. A food that they ask leave for, or that only the coach came up with, is advice and has to pass the food rules.
import type { CoachAction } from "@/lib/coach/actions";
import { catalogNameMatches, foodNamed, foodNameKey } from "@/lib/coach/food-names";
import { lexiconSpans } from "@/lib/coach/reply-mentions";

const plain = (text: string) => text.replace(/[\u2018\u2019]/g, "'");
const LOG = "(?:log|track|record)", SOON = "(?:please |just |also |quickly )*";
const DO_LOG = new RegExp(`(?:^|[.,!?;:\\n]\\s*|\\b(?:please|and|then|so|ok|okay|hey|hi|just|now|also|yes|yeah|sure)\\s+)${LOG}\\b|\\b(?:can|could|would|will) you ${SOON}${LOG}\\b`
  + `|\\b(?:want|need|like) (?:you )?to ${LOG}\\b|\\bforgot to ${LOG}\\b|\\b(?:add|put|write) (?:[\\w']+ ){1,6}(?:to|in|into) (?:my |the |today's )?(?:food )?(?:log|diary|journal)\\b`, "i");
const NOT_LOG = new RegExp(`\\b(?:don't|do not|never|not|without|stop) (?:\\w+ )?${LOG}`, "i"), IF = /\b(?:if|unless|in case) (?:i|we)\b|\bwish\b/i;
const HAD = "(?:just |now |already |also |currently |actually )*";
const ATE = new RegExp(`(?:\\b(?:i|we)(?:'ve| have)? |(?:^|[.!?;:\\n]\\s*))${HAD}(?:ate|had|drank|eaten|finished)\\b`, "i");
const EATING = new RegExp(`(?:\\b(?:i'm|i am|we're|we are) |(?:^|[.!?;:\\n]\\s*))${HAD}(?:having|eating|drinking|(?:about|going) to (?:have|eat|drink)|gonna (?:have|eat|drink))\\b`, "i");
const ASKS_AMOUNT = /\bhow (?:many|much) (?:calories|kcal|protein|carbs?|fat|fib(?:re|er)|sugar)\b|\b(?:calories|kcal|macros|protein|carbs) (?:in|of|for)\b/i;
/** "Can I have it?", "is that okay?", "what should I have?": what follows is advice. "Should I send you a photo?" is not. */
const ASKS_ADVICE = new RegExp(["\\b(?:can|could|may|should|shall|might|would) i (?:\\w+ )?(?:have|eat|drink|try|add|use|take|get|make|log|swap)\\b",
  "\\b(?:is|are|was|were|be|it's|that's|they're)\\b[^.!?\\n]{0,60}\\b(?:ok|okay|safe|allowed|fine|alright|healthy|good|bad|\\w+-free)\\b", "\\bhow (?:good|bad|healthy|safe)\\b",
  "\\b(?:fits?|suits?|allerg\\w*|intoleran\\w*|suggest\\w*|recommend\\w*|ideas?|options?|swap|substitute|rules?|best|better)\\b", "\\bwhat (?:should|can|could|else)\\b", "\\b(?:what|how) about\\b"].join("|"), "i");

/** They ask for the log itself, or say that they ate it. */
export const asksToLog = (text: string): boolean => {
  const said = plain(text);
  return !NOT_LOG.test(said) && !IF.test(said) && (DO_LOG.test(said) || ATE.test(said));
};

const LEAD = /^(?:(?:that|this|the|your|my|some|a|an|one|usual|bowl|cup|plate|glass|of) )+/;
/** "Overnight oats" names no "oats", and "rice milk" no "rice". */
export function namesFood(text: string, name: string): boolean {
  const tokens = foodNameKey(plain(text)).split(" "), spans = lexiconSpans(tokens), food = bare(name).split(" ");
  if (spans.some((span) => [span.name, tokens.slice(span.from, span.through).join(" ")].some((said) => catalogNameMatches(name, said) || said === food.join(" ")))) return true;
  return food[0] !== "" && tokens.some((_, from) => food.every((word, i) => tokens[from + i] === word)
    && !spans.some((span) => span.from < from + food.length && span.through > from && (span.from < from || span.through > from + food.length)));
}

export type LogAction = Extract<CoachAction, { kind: "log_meal" }>;
const bare = (name: string) => foodNameKey(name).replace(LEAD, "");
const itemOf = (log: LogAction, name: string) => log.items.find((item) => foodNamed([item], bare(name), "") !== null);
const isDish = (log: LogAction, name: string) => log.title !== undefined && foodNameKey(log.title) === bare(name);
const FOLLOWS = /\b(?:it|that|this|them|bowl|cup|portion|size|photo|picture|bigger|smaller|more|less|half|double|grams?|oz|calories|kcal|yes|yeah|yep|ok|okay|sure)\b|\d/i;
/** Whether a name is one of their own foods. `earlier` is what they wrote before in this chat, oldest first: "make it a bigger bowl" is still about the oats. */
export function ownFood(question: string, earlier: readonly string[] = [], logs: readonly LogAction[] = []): (name: string) => boolean {
  const theirs = (text: string) => !ASKS_ADVICE.test(plain(text)) && (asksToLog(text) || ASKS_AMOUNT.test(text) || (EATING.test(plain(text)) && !IF.test(plain(text))));
  const said = ASKS_ADVICE.test(plain(question)) ? [] : [question, ...FOLLOWS.test(question) ? earlier.slice(-3) : []].filter(theirs);
  return (name) => said.some((text) => namesFood(text, name)) || logs.some((log) => isDish(log, name) || itemOf(log, name) !== undefined);
}

const NOT_CHECKED = /\b(?:could|can|did)(?:n't|'t| ?not) (?:be )?(?:check|verif|confirm)\w*[^.!?,;]*/gi;
const ALLERGEN = "(?:any )?(?:allergens?|gluten|wheat|dairy|milk|lactose|nuts?|peanuts?|eggs?|soy|sesame|fish|shellfish|meat|pork|beef|alcohol)";
const SAYS_IT_FITS = new RegExp([`\\b(?:safe|allowed|compliant|friendly|suitable|rules?|allerg\\w*|diet\\w*|avoid\\w*|free of|\\w+-free|(?:no|without) ${ALLERGEN}|on[- ]plan|go ahead(?! and (?:send|snap|take|tap|share)))\\b`,
  "\\b(?:fits?|suits?) (?:well )?(?:in |into |within |with )?your?\\b(?! (?:\\w+ )?(?:calories|kcal|macros|targets?|goals?|day|protein|bowl)\\b)",
  "\\b(?:okay|ok|fine|good|right|works?) (?:for|with) you\\b", "\\byou (?:can|may) (?:\\w+ )?(?:have|eat|enjoy)\\b", "\\b(?:good|great|solid|smart|healthy|perfect) (?:choice|option|pick)\\b"].join("|"), "i");
/** A reply that calls a food safe, allowed or right for them. "I could not check it against your food rules" does not, and neither does the "gluten-free" of the bread that they said they had. */
export const saysItFits = (reply: string, question: string): boolean => SAYS_IT_FITS.test(plain(reply).replace(NOT_CHECKED, "")
  .replace(/\b\w+-free\b/gi, (free) => question.toLowerCase().includes(free.toLowerCase()) ? " " : free));

/** Says which of their own foods could not be checked. A dish that was logged by what goes into it is as sure as those foods are, and a food that has its own notice is not named twice. */
export function uncheckedNote(names: readonly string[], logs: readonly LogAction[], notices: readonly string[]): string | null {
  const open = names.flatMap((name) => {
    const dish = logs.find((log) => isDish(log, name) && !itemOf(log, name)), foods = dish?.items ?? logs.flatMap((log) => itemOf(log, name) ?? []);
    return foods.length ? foods.filter((item) => item.verdict !== "allowed" && !notices.some((n) => n === `Off-plan: ${item.name}.` || n.startsWith(`Not verified: ${item.name} (`))).map((item) => item.name) : [name];
  });
  const said = [...new Map(open.map((name) => [name.toLowerCase(), name])).values()];
  return said.length ? `I couldn\u2019t check ${said.length > 1 ? `${said.slice(0, -1).join(", ")} and ${said.at(-1)}` : said[0]} against your food rules.` : null;
}
