// The foods that a person named as their own: eaten, about to be eaten, to be logged, or to be counted. A reply can name these without a proven verdict,
// as long as it says so. A food that they ask leave for, or that only the coach came up with, is advice and has to pass the food rules.
import type { CoachAction } from "@/lib/coach/actions";
import { catalogNameMatches, foodNamed, foodNameKey } from "@/lib/coach/food-names";
import { lexiconSpans } from "@/lib/coach/reply-mentions";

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
const NOT_LOG = any([`(?:\\b(?:not|never|without|stop)|n't) (?:\\w+ )?${LOG}\\b`]), SUPPOSED = /\b(?:if|unless|in case) (?:i|we) (?:had|have|ate|eat|drink|drank|log|were)\b|\bwish\b/i;
const NOT_EATEN = /\b(?:no|not|nothing|none|never|except|skip\w*|almost|nearly|planned|wanted)\b|n't\b/i, UNSURE = /\b(?:not|n't) (?:sure|certain|know)\b|\bdon't know\b|\bno idea\b|\bwith(?:out| no) \w+/gi;
/** "Can I have it?", "is that okay?", "what's for dinner?": what follows is advice. "Should I send you a photo?" is not. */
const ASKS_ADVICE = any(["\\b(?:can|could|may|should|shall|might|would) i (?:\\w+ )?(?:have|eat|drink|try|add|use|take|get|make|log|swap)\\b",
  "\\b(?:is|are|was|were|be|it's|that's|they're)\\b[^.!?\\n]{0,60}\\b(?:ok|okay|safe|allowed|fine|alright|healthy|good|bad|\\w+[- ]free)\\b", "\\bhow (?:good|bad|healthy|safe)\\b",
  "\\b(?:fits?|suits?|allerg\\w*|intoleran\\w*|suggest\\w*|recommend\\w*|ideas?|options?|swap|substitute|rules?|best|better)\\b", "\\bwhat (?:should|can|could|else)\\b", "\\b(?:what|how) about\\b",
  "\\bwhat's (?:for|good)\\b", "\\bplan (?:my|the|a|me)\\b", "\\bgive me\\b"]);

/** Their message without the sentences that say not to log it, that only suppose it, or that say what they did not eat. */
const saidOf = (text: string): string[] => sentencesOf(text).filter((s) => !NOT_LOG.test(s) && !SUPPOSED.test(s) && !(ATE.test(s) && NOT_EATEN.test(s.replace(UNSURE, ""))));
/** They ask for the log itself, or say that they ate it. */
export const asksToLog = (text: string): boolean => saidOf(text).some((s) => ASKS_LOG.test(s) || ATE.test(s));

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
  lexiconSpans(foodNameKey(request).split(" ")).length ? saidOf(request).join(" ") : [...earlier.slice(-3), ...saidOf(request)].join("\n");

const itemOf = (log: LogAction, name: string) => log.items.find((item) => foodNamed([item], bare(name), "") !== null);
const isDish = (log: LogAction, name: string) => log.title !== undefined && foodNameKey(log.title) === bare(name);
const FOLLOWS = /\b(?:it|that|this|them|bowl|cup|portion|size|photo|picture|bigger|smaller|more|less|half|double|grams?|oz|calories|kcal|yes|yeah|yep|ok|okay|sure)\b|\d/i;
/** Whether a name is one of their own foods. `earlier` is what they wrote before in this chat, oldest first: "make it a bigger bowl" is still about the oats. */
function ownFood(question: string, earlier: readonly string[], logs: readonly LogAction[]): (name: string) => boolean {
  const advice = (text: string) => ASKS_ADVICE.test(text.replace(/\u2019/g, "'"));
  const theirs = (text: string) => advice(text) ? [] : saidOf(text).some((s) => ASKS_LOG.test(s) || ATE.test(s) || EATING.test(s) || ASKS_AMOUNT.test(s)) ? [saidOf(text).join(" ")] : [];
  const said = advice(question) ? [] : [question, ...FOLLOWS.test(question) ? earlier.slice(-3) : []].flatMap(theirs);
  return (name) => said.some((text) => namesFood(text, name)) || logs.some((log) => isDish(log, name) || itemOf(log, name) !== undefined);
}

/** "I could not check it", "I can't tell if it fits", "it is not verified yet": up to where the sentence goes on. */
const NOT_CHECKED = /\b(?:(?:could|can|did|do)(?:n't|'t| ?not) (?:be )?(?:check|verif|confirm|tell|know)|not sure|(?:is|are|was|were|has|have)(?:n't| not)(?: been)?(?: yet)? (?:check|verif|confirm))\w*(?:(?! but\b)[^.!?,;])*/gi;
/** What only the food rules can say: whether a food is allowed, and what is or is not in it. */
const RULE_WORDS = any(["\\b(?:safe|allowed|compliant|friendly|suitable|rules?(?! of thumb)|allerg\\w*|intoleran\\w*|toleran\\w*|tolerat\\w*|restrict\\w*|requirements?|diet\\w*|avoid\\w*|harmless|react\\w*|on[- ]plan|\\w+[- ]free)\\b",
  "\\b(?:vegan|vegetarian|halal|kosher|plant-based|meatless|celiac|coeliac|gluten|wheat|dairy|lactose|allergens?)\\b", "\\b(?:no|without|contains?|any) (?:any )?(?:milk|nuts?|peanuts?|eggs?|soy|sesame|fish|shellfish|meat|pork|beef|alcohol)\\b",
  "\\b(?:fits?|suits?) (?:well )?(?:in |into |within |with )?your?\\b(?! (?:\\w+ )?(?:calories|kcal|macros|targets?|goals?|day|protein|bowl)\\b)"]);
const PRAISE = /\b(?:fine|okay|ok|alright|good|great|perfect|smart|solid|healthy|clear|pass(?:es)?|works?|no|any|zero|none|nothing|neither|without)\b|n't\b/i;
const TO_EAT = any(["\\b(?:again|tomorrow|tonight|every day|daily|next time|instead|try|recommend|suggest|how about|why not|go for|go ahead|stick with)\\b(?! (?:and |sending |to )?(?:send|snap|tak|tap|shar)\\w*)",
  "(?:^|[,;:]\\s*|\\b(?:and|yes|you can|you could|you may|you should|like to|let's) )(?:have|eat|add|put|grab|keep|drink)\\b", "\\bfor (?:breakfast|lunch|dinner|supper)\\b(?=[^]*\\bhave\\b)"]);
const SIZE = /\b(?:photos?|pictures?|pics?|snap|sizes?|big|weigh\w*|portions?|servings?|bowl|cup|plate|slices?|grams?|kcal|calories|macros|amounts?|logged|log|labels?)\b|\d/i, ENJOY = /\benjoy\b/i;
/**
 * Which of their own foods a reply can name without a proven verdict. It can ask about the food, size it or log it. It cannot say that the food
 * is fine, what is in it, or to eat it (again): then the food rules have to pass it, as they do for advice.
 */
export function mayName(reply: string, question: string, earlier: readonly string[] = [], logs: readonly LogAction[] = []): (name: string) => boolean {
  const theirs = ownFood(question, earlier, logs), asked = question.toLowerCase(), offPlan = logs.some((log) => log.items.some((item) => item.verdict === "blocked"));
  const said = sentencesOf(reply).map((sentence) => ({ sentence, claim: sentence.replace(NOT_CHECKED, "").replace(/\b\w+-free\b/gi, (free) => asked.includes(free.toLowerCase()) ? "" : free), asks: /\?\s*$/.test(sentence) }));
  return (name) => theirs(name) && said.every(({ sentence, claim, asks }) => {
    const names = namesFood(sentence, name), points = names || /\b(?:it|its|it's|that|this|they|they're|them|those|these)\b/i.test(claim), title = logs.some((log) => log.title !== undefined && foodNameKey(log.title) === foodNameKey(sentence));
    if (points && !title && TO_EAT.test(claim)) return false;
    if (asks || title) return true;
    if (RULE_WORDS.test(claim)) return false;
    const sizes = SIZE.test(claim) || claim !== sentence || (ENJOY.test(claim) && !offPlan);
    return names ? sizes && !PRAISE.test(claim) : !points || sizes || !PRAISE.test(claim);
  });
}

/**
 * Says which of their own foods could not be checked. A dish that was logged by what goes into it is as sure as those foods are, and a food that
 * has its own notice, or of which the reply says it already, is not named twice.
 */
export function uncheckedNote(names: readonly string[], reply: string, logs: readonly LogAction[], notices: readonly string[]): string | null {
  const told = sentencesOf(reply).filter((s) => s.replace(NOT_CHECKED, "") !== s), words = foodNameKey(reply).split(" ");
  const open = names.flatMap((name) => {
    const dish = logs.find((log) => isDish(log, name) && !itemOf(log, name)), foods = dish?.items ?? logs.flatMap((log) => itemOf(log, name) ?? []);
    if (foods.length) return foods.filter((item) => item.verdict !== "allowed" && !notices.some((n) => n === `Off-plan: ${item.name}.` || n.startsWith(`Not verified: ${item.name} (`))).map((item) => item.name);
    return told.some((s) => namesFood(s, name)) ? [] : [lexiconSpans(words).find((span) => catalogNameMatches(name, span.name))?.name ?? name];
  });
  const said = [...new Map(open.map((name) => [name.toLowerCase(), name])).values()];
  return said.length ? `I couldn\u2019t check ${said.length > 1 ? `${said.slice(0, -1).join(", ")} and ${said.at(-1)}` : said[0]} against your food rules.` : null;
}
