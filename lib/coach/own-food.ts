// The foods that a person named as their own: eaten, about to be eaten, to be logged, or to be counted. A reply can size, count and log these without a
// proven verdict, as long as it says so. A food that they ask leave for, or that only the coach came up with, is advice and has to pass the food rules.
import type { CoachAction } from "@/lib/coach/actions";
import { catalogNameMatches, foodNamed, foodNameKey } from "@/lib/coach/food-names";
import { lexiconSpans } from "@/lib/coach/reply-mentions";

export type LogAction = Extract<CoachAction, { kind: "log_meal" }>;
/** What stands in for an answer that had nothing plain to say about their own food. */
export const RECORD_READY = "Your food record is ready.", ASK_SIZE = "Tell me the size or the grams, and I\u2019ll log it.";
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

const itemOf = (log: LogAction, name: string) => log.items.find((item) => foodNamed([item], bare(name), "") !== null);
const isDish = (log: LogAction, name: string) => log.title !== undefined && foodNameKey(log.title) === bare(name);
const FOLLOWS = /\b(?:it|that|this|them|bowl|cup|portion|size|photo|picture|bigger|smaller|more|less|half|double|grams?|oz|calories|kcal|yes|yeah|yep|ok|okay|sure)\b|\d/i;
/** Whether a name is one of their own foods. `earlier` is what they wrote before in this chat, oldest first: "make it a bigger bowl" is still about the oats. */
export function ownFood(question: string, earlier: readonly string[] = [], asked: readonly LogAction[] = [], logs: readonly LogAction[] = []): (name: string) => boolean {
  const advice = (text: string) => ASKS_ADVICE.test(text.replace(/\u2019/g, "'"));
  const theirs = (text: string) => advice(text) ? [] : saidOf(text).some((s) => ASKS_LOG.test(s) || ATE.test(s) || EATING.test(s) || ASKS_AMOUNT.test(s)) ? [saidOf(text).join(" ")] : [];
  const said = advice(question) ? [] : [question, ...FOLLOWS.test(question) ? earlier.slice(-3) : []].flatMap(theirs);
  // "Overnight oats for breakfast" asks for nothing, and a log of the food that it names is still theirs.
  const eaten = [...asked, ...advice(question) ? [] : logs.filter((log) => [log.title ?? "", ...log.items.map((item) => item.name)].some((name) => name && namesFood(question, name)))];
  return (name) => said.some((text) => namesFood(text, name)) || eaten.some((log) => isDish(log, name) || itemOf(log, name) !== undefined);
}

/** The words of an answer that sizes a food, counts it, logs it or asks for a photo. None of them can call a food safe or good, or say what is in it. */
const PLAIN = new Set(("a an the and or of for to in on at as with from by if so then than per each i i'm i've i'll me my we you your yours it its it's that that's this these those they they're them there "
  + "is are was were be been has have had do did does will would can could how what which when where who now already here left leaves rest but got need "
  + "usual usually typical typically regular whole half full quarter few couple one two three four five six big bigger small smaller large larger medium about around roughly approximately exact exactly total average more less much many different "
  + "photo photos picture pictures pic camera size sizes sized portion portions serving servings bowl bowls cup cups plate plates glass mug jar slice slices piece pieces g gram grams oz ounces ml kcal calories calorie protein carbs carb fat macros "
  + "amount amounts number numbers estimate estimated guess assume assumed assuming depends comes come brings makes look looks "
  + "log logs logged logging entry record counted saved put breakfast lunch dinner supper snack meal day today tonight send tap plus button text box chat take taken took off remove add change edit correct adjust update tell let know use used using").split(" "));
const WITH_PHOTO = new Set("work works help helps better easier easiest please too also snap share upload".split(" ")), PHOTO = /\b(?:photos?|pictures?|pic)\b/i, LOG_WORD = /\b(?:logged|log|entry|record)\b/i;
/** Such a sentence counts, logs, asks for the size, or is about a photo. "Yes, you can" is none of these. */
const COUNTS = /\b(?:log\w*|entry|record|photos?|pictures?|pic|camera|size[ds]?|big|bigger|small|smaller|large|larger|medium|much|many|more|less|different|portions?|servings?|slices?|pieces?|whole|amount|kcal|calories|estimated?|guess)\b|\d/i;
const OPENER = /^(?:(?:yes|yep|sure|okay|ok|great|done|got it|thanks|of course|good question)[,!:.]* )+/i;
/** "Have 300 g", "you can have it", "how about 300 g": these say what to eat. "How much did you have?" and "you have 900 kcal left" do not. */
const TO_EAT = /(?:(?:^|[,;:]\s*)|\b(?:and|then|now|can|could|will|would|to|you|i|we) (?:\w+ )?)have\b(?! (?:you|logged|put|counted|saved|changed|taken)\b)(?! (?:about |around |roughly )?[\d.,]+ (?:kcal|calories)\b)|\bhow about (?!a (?:photo|picture|pic)\b)/i;
const DOES = /\b(?:need|add|take|use|change|update|put)\b/i, WHEN = /\b(?:breakfast|lunch|dinner|supper|snack|meal|today|tonight)\b/i, WAS = /\b(?:was|were|had|did)\b/i;
const SAYS = /\b(?:is|are|has|have|comes?|makes|depends|leaves|tell|let|tap|how (?:much|many|big))\b/i;
/** What only the food rules can say. As a part of a name ("gluten-free oats") it stays when they said it themselves. */
const CLAIM = /^(?:free|\w+free|gluten|dairy|lactose|celiac|coeliac|safe|safely|healthy|vegan|vegetarian|halal|kosher|allergy|allergen|friendly|approved|clean|no|non|zero|without)$/;

const wordsOf = (texts: readonly string[]) => texts.flatMap((text) => foodNameKey(text.replace(/\u2019/g, "'")).split(" "));
const partsOf = (texts: readonly string[]) => new Set(wordsOf(texts).flatMap((word) => [word, ...word.split("-")]));
const saysMore = (word: string, theirs: ReadonlySet<string>) => word.split("-").some((part) => CLAIM.test(part) && !theirs.has(part));
/** A log that the model calls "Gluten-free overnight oats", when they did not. */
export const claimsInTitle = (logs: readonly LogAction[], asked: readonly string[]): boolean => wordsOf(logs.flatMap((log) => log.title ?? [])).some((word) => saysMore(word, partsOf(asked)));

/**
 * An answer with a food in it that could not be checked, cut down to what it can still say: each sentence that only sizes, counts or logs the
 * food, or is about a photo. It lists the words that can stand there, so a new way to call the food fine, or to tell them to eat it, is left out.
 * `confirmed` holds the sentences that match the log word by word, amounts too.
 */
export function plainAnswer(reply: string, asked: readonly string[], names: readonly string[], logs: readonly LogAction[], confirmed: readonly string[]): string {
  const theirs = partsOf(asked);
  const held = wordsOf([...names, ...asked.flatMap((text) => lexiconSpans(wordsOf([text])).map((span) => span.name)), ...logs.flatMap((log) => log.items.map((item) => item.name))]);
  const foods = new Set([...held, ...wordsOf(logs.flatMap((log) => log.title ?? [])).filter((word) => theirs.has(word) || held.includes(word))]
    .filter((word) => !PLAIN.has(word) && !saysMore(word, theirs)));
  return reply.split(/(?<=[.!?])\s+/).filter((sentence) => {
    const said = sentence.trim().replace(/[\u2018\u2019]/g, "'"), rest = said.replace(OPENER, ""), photo = PHOTO.test(rest);
    const words = foodNameKey(rest.replace(/\bnext to\b/gi, "to")).split(" "), names = words.some((word) => foods.has(word));
    if (!COUNTS.test(rest) || (rest !== said && !photo && !LOG_WORD.test(rest))) return false;
    if (!words.every((word) => /^\d+(?:g|ml|oz|kcal)?$|^meal-?\d$/.test(word) || PLAIN.has(word) || foods.has(word) || (photo && WITH_PHOTO.has(word)))) return false;
    // What the coach did or can do, and what they had, is no advice.
    const claim = rest.replace(/\bi(?:'ve| have)? put\b/gi, "logged").replace(/\bi(?:'ll| can| will)? (?:add|take|use|change|update)\b/gi, "").replace(/\b(?:(?:did|do) (?:you|i|we)|about to) have\b/gi, "had"), logged = LOG_WORD.test(claim);
    if (TO_EAT.test(claim) || (DOES.test(claim) && !photo && !logged && !/\b(?:button|size|amount|off)\b/i.test(claim))) return false;
    const grams = [...rest.matchAll(/(\d+(?:\.\d+)?)\s*(?:g|grams?)\b(?! (?:protein|carbs?|fat)\b)/gi)].map(([, said]) => Number(said));
    if (logged && logs.length && grams.length && !confirmed.includes(sentence)) return grams.length === 1 && logs.some((log) => log.items.reduce((sum, item) => sum + item.grams, 0) === grams[0]);
    // "Two more slices" without a verb is an offer.
    return photo || logged || WAS.test(claim) || (SAYS.test(claim) && !(names && WHEN.test(claim))) || (!names && /\b(?:kcal|calories)\b/i.test(claim) && !/\bmore\b/i.test(claim));
  }).join(" ");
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
