// The foods that a person named as their own: eaten, about to be eaten, to be logged, or to be counted. A reply can size, count and log these without a
// proven verdict, as long as it says so. A food that they ask leave for, or that only the coach came up with, is advice and has to pass the food rules.
import type { CoachAction } from "@/lib/coach/actions";
import { catalogNameMatches, foodNamed, foodNameKey } from "@/lib/coach/food-names";
import { lexiconSpans } from "@/lib/coach/reply-mentions";
import { DISH_MARKERS } from "@/lib/search/rerank";

export type LogAction = Extract<CoachAction, { kind: "log_meal" }>;
const any = (parts: readonly string[]) => new RegExp(parts.join("|"), "i");
const sentencesOf = (text: string) => text.replace(/[\u2018\u2019]/g, "'").split(/(?<=[.!?;])\s+|\n+/).filter((sentence) => sentence.trim());

const LOG = "(?:log|track|record|register)", MEAL = "(?:breakfast|brunch|lunch|dinner|supper|snacks?|meal ?\\d?)", START = "(?:^|[.,!?;:]\\s*)", HAD = "(?:just |now |already |also |currently |actually )*";
const ASKS_LOG = any([`(?:${START}|\\b(?:please|and|then|so|ok|okay|hey|hi|just|now|also|yes|yeah|sure) )${LOG}\\b`, `\\b(?:can|could|would|will) you (?:please |just |also |quickly )*${LOG}\\b`,
  `\\b(?:want|need|like) (?:you )?to ${LOG}\\b`, `\\bforgot to ${LOG}\\b`, "\\b(?:put|mark|note|jot|write) down\\b", "\\bnote (?:it|them)\\b",
  `\\b(?:add|put|enter|save|note|mark|write|register) [^.!?]{1,60}\\b(?:to|for|as|in|into|on) (?:my |the |today's )?(?:food )?(?:${MEAL}|log|diary|journal|today)\\b`]);
const ATE = any([`(?:\\b(?:i|we)(?:'ve| have)? |${START})${HAD}(?:ate|had(?! to\\b)|drank|eaten|finished (?:my|the|an?|some|eating))\\b`, `${START}(?:my |today's )?${MEAL}(?: today)?(?: was| were|:)`]);
const EATING = any([`(?:\\b(?:i'm|i am|we're|we are) |${START})${HAD}(?:having|eating|drinking|(?:about|going) to (?:have|eat|drink)|gonna (?:have|eat|drink))\\b`]);
const ASKS_AMOUNT = any(["\\bhow (?:many|much) (?:calories|kcal|protein|carbs?|fat|fib(?:re|er)|sugar)\\b", "\\b(?:calories|kcal|macros|protein|carbs) (?:in|of|for)\\b"]);
const NOT_LOG = any([`(?:\\b(?:not|never|without|stop)|n't) (?:\\w+ )?(?:${LOG}|add|put|enter|save|note|mark|write|jot)\\b`]), SUPPOSED = /\b(?:if|unless|in case) (?:i|we) (?:had|have|ate|eat|drink|drank|log|were)\b|\bwish\b/i;
const NEARLY = /\b(?:almost|nearly) (?:ate|had|finished)\b/i, NOT_EATEN = /\b(?:no|not|nothing|none|never|except|skip\w*|planned|wanted|hoped|thought|instead of|dream\w*|craving|fight|enough)\b|n't\b/i, UNSURE = /\b(?:not|n't) (?:sure|certain|know)\b|\bdon't know\b|\bno idea\b|\bwith(?:out| no) \w+/gi;
/** "Dinner: pizza or salad?" */
const CHOICE = /\b(?:or|should|can|could)\b[^?]*\?\s*$|:[^?]*\?\s*$/i;
/** "Can I have it?", "is that okay?", "what's for dinner?": what follows is advice. "Should I send you a photo?" is not. */
const ASKS_ADVICE = any(["\\b(?:can|could|may|should|shall|might|would) i (?:\\w+ )?(?:have|eat|drink|try|add|use|take|get|make|log|swap)\\b",
  "\\b(?:is|are|was|were|be|it's|that's|they're)\\b[^.!?\\n]{0,60}\\b(?:ok|okay|safe|allowed|fine|alright|healthy|good|bad|\\w+[- ]free)\\b", "\\bhow (?:good|bad|healthy|safe)\\b",
  "\\b(?:fits?|suits?|allerg\\w*|intoleran\\w*|suggest\\w*|recommend\\w*|ideas?|options?|swap|substitute|rules?|best|better)\\b", "\\bwhat (?:should|can|could|else)\\b", "\\b(?:what|how) about\\b",
  "\\bwhat's (?:for|good)\\b", "\\bplan (?:my|the|a|me)\\b", "\\bgive me\\b"]);

/** The words before the first food, in its own part of the sentence: "I had oats, nothing else" says that they had them. */
function beforeFood(sentence: string): string {
  for (const part of sentence.split(/[,;]/)) {
    const tokens = foodNameKey(part).split(" "), first = lexiconSpans(tokens)[0];
    if (first) return tokens.slice(0, first.from).join(" ");
  }
  return sentence;
}
/** Their message without the sentences that say not to log it, that only suppose it, or that say what they did not eat. */
const saidOf = (text: string): string[] => sentencesOf(text).filter((s) => !NOT_LOG.test(s) && !SUPPOSED.test(s) && !NEARLY.test(s) && !(ATE.test(s) && NOT_EATEN.test(beforeFood(s.replace(UNSURE, "")))));
/** They ask for the log itself, or say that they ate it. */
export const asksToLog = (text: string): boolean => saidOf(text).some((s) => ASKS_LOG.test(s) || (ATE.test(s) && !CHOICE.test(s)));

/** They ask for the log in so many words. */
export const wantsLog = (text: string): boolean => saidOf(text).some((s) => ASKS_LOG.test(s));

const bare = (name: string) => foodNameKey(name).replace(/^(?:(?:that|this|the|your|my|some|a|an|one|usual|bowl|cup|plate|glass|of) )+/, "");
const plainly = (name: string) => bare(name).replace(/^(?:(?:raw|cooked|roasted|grilled|fried|boiled|baked) )+/, "");
/** "Overnight oats" names no "oats", and "rice milk" no "rice". "Grilled chicken salad" is a "chicken salad". */
export function namesFood(text: string, name: string): boolean {
  const tokens = foodNameKey(text.replace(/\u2019/g, "'")).split(" "), spans = lexiconSpans(tokens), food = bare(name).split(" ");
  if (spans.some((span) => [span.name, tokens.slice(span.from, span.through).join(" ")].some((said) => catalogNameMatches(name, said) || plainly(said) === food.join(" ")))) return true;
  return food[0] !== "" && tokens.some((_, from) => food.every((word, i) => tokens[from + i] === word)
    && !spans.some((span) => span.from < from + food.length && span.through > from && (span.from < from || span.through > from + food.length)));
}
/** What says which food they mean: this message, or the last ones before it when it names none ("yes, log it"). */
export const namedIn = (request: string, earlier: readonly string[] = []): string =>
  lexiconSpans(foodNameKey(request).split(" ")).length ? saidOf(request).join(" ") : [...(/\b(?:it|that|this|them|those|these)\b/i.test(request) ? earlier.slice(-3).flatMap(saidOf) : []), ...saidOf(request)].join("\n");

/** What can stand before a food in "a big bowl of overnight oats for breakfast". */
const JUST = new Set("a an the my some another quick little about one two three four half big small large medium usual bowl bowls cup cups plate plates glass slice slices piece pieces of g grams oz ml and with for at breakfast lunch dinner supper snack today this morning".split(" "));
const isJustFood = (sentence: string) => !/\?\s*$/.test(sentence) && foodNameKey(beforeFood(sentence)).split(" ").every((word) => !word || JUST.has(word) || /^\d/.test(word));
const itemOf = (log: LogAction, name: string) => log.items.find((item) => foodNamed([item], bare(name), "") !== null);
const isDish = (log: LogAction, name: string) => log.title !== undefined && foodNameKey(log.title) === bare(name);
const FOLLOWS = /\b(?:it|that|this|them|bowl|cup|portion|size|photo|picture|bigger|smaller|more|less|half|double|grams?|oz|calories|kcal|yes|yeah|yep|ok|okay|sure)\b|\d/i;
/** Whether a name is one of their own foods. `earlier` is what they wrote before in this chat, oldest first: "make it a bigger bowl" is still about the oats. */
export function ownFood(question: string, earlier: readonly string[] = [], asked: readonly LogAction[] = [], logs: readonly LogAction[] = []): (name: string) => boolean {
  const advice = (text: string) => ASKS_ADVICE.test(text.replace(/\u2019/g, "'"));
  const theirs = (text: string) => advice(text) ? [] : saidOf(text).some((s) => ASKS_LOG.test(s) || ATE.test(s) || EATING.test(s) || ASKS_AMOUNT.test(s)) ? [saidOf(text).join(" ")] : [];
  const said = advice(question) ? [] : [question, ...FOLLOWS.test(question) ? earlier.slice(-3) : []].flatMap(theirs);
  // "Overnight oats for breakfast" asks for nothing, and a log of the food that it names is still theirs.
  const eaten = [...asked, ...advice(question) || !saidOf(question).some(isJustFood) ? [] : logs.filter((log) => [log.title ?? "", ...log.items.map((item) => item.name)].some((name) => name && namesFood(question, name)))];
  return (name) => said.some((text) => namesFood(text, name)) || eaten.some((log) => isDish(log, name) || itemOf(log, name) !== undefined);
}

/** What only the food rules can say of a food. */
const CLAIM = /^(?:free|\w+free|gf|df|gluten|dairy|lactose|c(?:o)?eliacs?|safe|safely|healthy|vegan|vegetarian|halal|kosher|allergy|allergen|friendly|approved|allowed|suitable|compliant|clean|ok|okay|fine|no|non|zero|without)$/;
export const saysClaim = (word: string): boolean => word.split("-").some((part) => CLAIM.test(part));
const DENIES = /^(?:no|non|not|never|zero|without|minus)$/, PRAISE = /^(?:good|great|best|better|right|perfect|fits?|suits?)$/, JOINS = /^(?:and|with|on|in|of)$/;
/** Their other words name the dish: "ramen" is in no list. */
const SMALL = /^(?:i|we|my|me|the|a|an|for|to|at|as|it|this|that|you|your|can|could|please|log|had|have|having|ate|some|about|just|now|today|is|was|rules?|within|diet|plan|)$/;
/** What a title can say beside its foods. */
const NEUTRAL = /^(?:bowls?|cups?|plates?|glass|jar|mug|slices?|homemade|leftovers?|usual|big|small|medium|large|half|double|breakfast|brunch|lunch|dinner|supper|snacks?|toast)$/;
/** The sentences in which they say what they ate or what to log. "Are overnight oats good for celiacs?" says nothing of the kind. */
export const statedIn = (asked: readonly string[]): string[] => asked.flatMap(saidOf).filter((s) => !ASKS_ADVICE.test(s) && (ASKS_LOG.test(s) || ATE.test(s) || EATING.test(s)));
/**
 * The same logs, with only the foods in a title: "GF overnight oats" and "Overnight oats within your rules" are "overnight oats". No list of claims
 * is ever complete, so a word stays only when it names a food or an amount, or is one of theirs. "Log my gluten-free bread" calls it so itself, and that title stays.
 */
export function withPlainTitles<T extends CoachAction>(actions: readonly T[], asked: readonly string[]): T[] {
  const stated = statedIn(asked).map((text) => ` ${foodNameKey(text).replace(/-/g, " ")} `);
  return actions.map((action) => {
    if (action.kind !== "log_meal" || action.title === undefined || stated.some((text) => text.includes(` ${foodNameKey(action.title!).replace(/-/g, " ")} `))) return action;
    const words = action.title.split(/\s+/), plain = words.map(foodNameKey), foods = new Set([...lexiconSpans(plain).flatMap((span) => plain.slice(span.from, span.through)), ...action.items.flatMap((item) => foodNameKey(item.name).split(" ")), ...stated.flatMap((text) => text.split(" ")).filter((word) => !SMALL.test(word))]);
    const names = plain.map((word, i) => word !== "" && (foods.has(word) || NEUTRAL.test(word) || DISH_MARKERS.has(word.replace(/s$/, ""))) && !JOINS.test(word) && !saysClaim(word) && !PRAISE.test(word) && !/^(?:free|friendly|safe)$/.test(plain[i + 1] ?? "") && !DENIES.test(plain[i - 1] ?? ""));
    // "Overnight oats with no nuts and milk" ends before the "no".
    const denied = plain.findIndex((word, i) => DENIES.test(word) && names.slice(0, i).includes(true)), end = denied < 0 ? words.length : denied;
    const title = words.filter((_, i) => i < end && (names[i] || (JOINS.test(plain[i]) && names[i + 1] && names.slice(0, i).includes(true)))).join(" ").replace(/[^\p{L}\p{N}%)]+$/u, "");
    return { ...action, title: title ? title[0].toUpperCase() + title.slice(1) : undefined };
  });
}

/**
 * Says which of their own foods could not be checked. A dish that was logged by what goes into it is as sure as those foods are, and a food that
 * has its own notice is not named twice.
 */
export function uncheckedNote(names: readonly string[], reply: string, logs: readonly LogAction[], notices: readonly string[]): string | null {
  const words = foodNameKey(reply).split(" ");
  const open = names.flatMap((name) => {
    const dish = logs.find((log) => isDish(log, name) && !itemOf(log, name)), foods = dish?.items ?? logs.flatMap((log) => itemOf(log, name) ?? []);
    if (foods.length) return foods.filter((item) => item.verdict !== "allowed" && !notices.some((n) => n === `Off-plan: ${item.name}.` || n.startsWith(`Not verified: ${item.name} (`))).map((item) => item.name);
    return [lexiconSpans(words).find((span) => catalogNameMatches(name, span.name))?.name ?? name];
  });
  const said = [...new Map(open.map((name) => [name.toLowerCase(), name])).values()];
  return said.length ? `I couldn\u2019t check ${said.length > 1 ? `${said.slice(0, -1).join(", ")} and ${said.at(-1)}` : said[0]} against your food rules.` : null;
}
