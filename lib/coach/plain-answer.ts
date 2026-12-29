// What an answer can still say about a food of theirs that the food rules could not check: how much it was, how many calories it has, that it is
// logged, and that a photo helps. A sentence has to have one of the forms below from its first word to its last. So no wording can call the food
// fine, say what is not in it, or tell them to eat it: such a sentence has no form here, and is left out.
import { catalogFoodNames, foodNameKey } from "@/lib/coach/food-names";
import { type LogAction, saysClaim, statedIn } from "@/lib/coach/own-food";
import { lexiconSpans } from "@/lib/coach/reply-mentions";

/** What stands in for an answer that had nothing plain to say. */
export const RECORD_READY = "Your food record is ready.", ASK_SIZE = "Tell me the size or the grams, and I\u2019ll log it.";

// `f` stands for a food. An amount never starts with 0: "0 g milk" says what is not in it. "12:30" is a time, and no amount.
const N = "[1-9]\\d*(?:[.,]\\d+)*", ABOUT = "(?:(?:about|around|roughly|approximately|near|close to) )?";
const AMOUNT = `${ABOUT}${N} ?(?:kcal|calories|g|grams?|ml|oz)(?: (?:of )?(?:protein|carbs|fat))?`, AMOUNTS = `${AMOUNT}(?:,? (?:and |or )?${AMOUNT})*`;
const THING = `f|a|an|the|your|my|this|that|of|with|and|plus|or|usual|typical|normal|regular|medium|big|small|large|half|quarter|whole|full|few|couple|one|two|three|four|five|six|about|around|roughly|bowls?|cups?|plates?|glass|glasses|mug|jar|pot|slices?|pieces?|servings?|portions?|grams?|g|ml|oz|${N}(?:g|ml|oz)?`;
// No word stands twice in a list, and one comma at most between two: so a sentence can be read in one way only, and quickly.
const list = (words: string) => `(?:${words})(?:,? (?:${words}))*`;
const THINGS = list(THING), MEAL = "breakfast|brunch|lunch|dinner|supper|snack|meal[- ]?\\d", PHOTO = "(?:a|the|that|your|one) (?:photo|picture|pic)", OF = `(?: of (?:it|${THINGS}))?`;
const TAIL = `(?:[,:]? (?:${THING}|it|[0-2]?\\d:[0-5]\\d|for you|for|as|at|to|in|on|under|${MEAL}|today|tonight|now|already|including|assuming|using|made|homemade|eaten|from|log|kcal|calories|protein|carbs|fat|${N}kcal))*`;
const OFF = "(?:this|that|mine|the first)(?: one| entry)? (?:off|out)", CHANGE = "(?:change|correct|update|adjust|edit|size)", MORE = "(?:more|less|bigger|smaller|different|larger)";
const IF = `if (?:it|that|yours|you|${THINGS}) (?:was|were|is|are|had|looks?|looked) (?:a |a lot |much )?(?:${MORE}(?: or ${MORE})?(?: than (?:that|this|${AMOUNT}))?|${THINGS})`;
const forms = (parts: readonly string[]) => new RegExp(`^(?:${parts.join("|")})$`);

const SAYS = forms([
  // Logged
  `(?:i(?:'ve| have)? )?(?:just |now |already )?logged${TAIL}`, `${THINGS} (?:(?:is|are) )?(?:now |already )?(?:logged|in (?:the|your) log)${TAIL}`, `i(?:'ve| have)? (?:put|added) (?:it|${THINGS}) (?:in|to|under|as) (?:(?:a )?(?:${MEAL})|(?:the|your) log)${TAIL}`,
  `i(?:'ve| have)? (?:used|assumed|took|counted|estimated) ${THINGS}(?:,? ${AMOUNTS})?`, `i can log (?:it|the (?:exact )?(?:size|amount)|${THINGS})(?: now| for you)?`, "i (?:just |only |still )?need (?:the|a|your) (?:size|amount|grams)",
  // How much, and how many calories
  `(?:(?:it|that)(?:'s| is| was| has)|they(?:'re| are| were| have)|${THINGS} (?:is|are|was|were|has|have)|(?:it|that|they|${THINGS}) (?:comes?|came) to|you had) (?:usually |typically |normally )?${AMOUNTS}(?: (?:per|a|for|in|each) ${THINGS})?`,
  `${ABOUT}${N} (?:kcal|calories)(?: (?:per|a|for|in|each) ${THINGS})?`, `you had ${THINGS}`,
  `(?:that leaves(?: you)?(?: with)?|that puts you at|you(?: still| now)? have) ${ABOUT}${N} (?:kcal|calories)(?: left)?(?: for (?:the rest of )?(?:the day|today)| today)?`, `${ABOUT}${N} (?:kcal|calories) (?:is|are) left(?: for (?:the rest of )?(?:the day|today)| today)?`,
  // A photo
  `(?:you can |please )*(?:send|take|snap|add|share|upload)(?: me)? ${PHOTO}${OF}(?: (?:${IF}|too))?`, `${PHOTO}${OF} (?:helps?|works?|would help)(?: too| better| best| more)?`, `${PHOTO}${OF} (?:sizes|shows) (?:it|the (?:size|amount)|${THINGS})(?: better)?`, `if you (?:have|send|take|log) ${PHOTO}`, `send it(?: here)?`,
  "(?:tap|use|press) the plus button(?: next to the text box)?(?: (?:to|and) (?:send|add|take|share) (?:it|one|a photo))?", `(?:from (?:it|that) )?i(?:'ll| can| will)? (?:size|read|estimate|${CHANGE}) (?:it|the (?:size|amount|bowl|portion|foods|entry)|${THINGS})(?: better| from it| from that)?(?: ${IF})?`,
  "this chat takes no photos",
  // Corrections
  `(?:tell me|let me know)(?: ${IF}| the (?:size|amount|grams)| how (?:much|big|many)(?: (?:it|they|that) (?:was|is|were))?)?`, IF, `(?:tell me and |and )?i(?:'ll| can| will)? take ${OFF}`, `you can ${CHANGE} (?:it|the amount)(?: (?:any ?time|later|in the log))?`, `tap it to ${CHANGE} (?:it|the (?:size|amount))`,
]);
const ASKS = forms([
  `how (?:big|much|many|large)(?:,? (?:${THING}|was|were|is|are|it|they|did|do|you|have|had|eat|drink|about to|going to|in|on|at|for|today|tonight|${MEAL}|how|much|many))*`,
  `(?:was|were|is|are|did) (?:it|that|they|you|${THINGS})(?:,? (?:${THING}|it|they|have|had|eat|drink|${MORE}|than))*`, `what (?:was|were|is) (?:in|on) (?:it|${THINGS})`, `(?:have you got|do you have|how about|can you send(?: me)?) ${PHOTO}${OF}`, `${PHOTO}${OF}`,
]);
/** "Yes" and "sure" could answer "is it allowed?", so they stand only before a log or a photo. */
const NEUTRAL = /^(?:(?:good question|got it|thanks|done|great)[,!:.]* )+/, YES = /^(?:(?:yes|yep|sure|okay|ok|of course)[,!:.]* )+/, ABOUT_LOG = /\b(?:log|logged|photo|picture|pic)\b/;

/** A name can lose these and still say the same food: "oats" are "rolled oats", and "milk" is no "oat milk". */
export const PREPARED = new Set("raw cooked roasted grilled fried boiled baked steamed dry dried rolled whole plain fresh".split(" "));

/** A longer sentence says more than a size. */
const LONGEST = 260;
const fits = (part: string, asks: boolean) => SAYS.test(part) || (asks && ASKS.test(part));
const everyPart = (text: string, between: RegExp, asks: boolean) => text.split(between).every((part) => fits(part.replace(/^(?:and|so|but) /, ""), asks));

const wordsOf = (texts: readonly string[]) => texts.flatMap((text) => foodNameKey(text.replace(/\u2019/g, "'")).split(" ")), KNOWN = new RegExp(`^(?:${THING}|in|on|for|to|)$`);
/** Each amount of a sentence is that of the food that it stands before, else of the one that it stands behind, else that of a whole log. */
function rightAmounts(sentence: string, logs: readonly LogAction[]): boolean {
  const total = (log: LogAction) => log.items.reduce((sum, item) => sum + item.grams, 0);
  const bare = (text: string) => wordsOf([text.replace(/ (?:with|and|plus)\b.*$/, "")]).filter((word) => !KNOWN.test(word) && word !== "logged");
  let from = 0;
  return [...sentence.matchAll(/(\d[\d.,]*) ?(g|grams?|ml|oz)\b(?! (?:of )?(?:protein|carbs|fat)\b)([^\d,:;]*)/g)].every((match) => {
    const [whole, amount, unit, after] = match, before = sentence.slice(from, match.index).replace(/^[ ,]*(?:and|plus|with) /, "");
    from = match.index + whole.length;
    const said = Number(amount.replace(/,(?=\d{3}\b)/g, "").replace(",", ".")) * (unit === "oz" ? 28.35 : 1), behind = bare(after), next = behind.length ? behind : bare(before);
    const about = logs.flatMap((log) => {
      const parts = log.items.map((item) => ({ grams: item.grams, words: wordsOf([item.name]) })), titled = wordsOf([log.title ?? ""]);
      if (next.some((word) => titled.includes(word) && !parts.some((part) => part.words.includes(word)))) return [total(log)];
      return parts.filter((part) => next.some((word) => part.words.includes(word))).map((part) => part.grams);
    });
    return (about.length ? about : logs.map(total)).some((grams) => Math.abs(grams - said) <= (unit.startsWith("g") ? 0 : grams / 10));
  });
}

/** A sentence that says a food is logged names it in full: "milk" is not the "oat milk" that the log holds. */
function wholeNames(sentence: string, logs: readonly LogAction[]): boolean {
  const said = wordsOf([sentence]), foods = logs.flatMap((log) => log.items.map((item) => ({ words: wordsOf([item.name]),
    full: catalogFoodNames(item.name).some((form) => wordsOf([form]).every((word) => said.includes(word) || PREPARED.has(word))) })));
  return said.every((word) => KNOWN.test(word) || !foods.some((food) => food.words.includes(word)) || foods.some((food) => food.full && food.words.includes(word)));
}

/**
 * The sentences of `reply` that have such a form. `names` are the unchecked foods; without them, only the foods in `logs` can be named, because
 * another food of the reply was held back. `confirmed` holds the sentences that match the log word by word, amounts too.
 */
export function plainAnswer(reply: string, asked: readonly string[], names: readonly string[], logs: readonly LogAction[], confirmed: readonly string[]): string {
  const theirs = new Set(wordsOf(statedIn(asked)));
  const held = wordsOf([...names, ...(names.length ? asked : []).flatMap((text) => lexiconSpans(wordsOf([text])).map((span) => span.name)), ...logs.flatMap((log) => log.items.map((item) => item.name))]);
  const foods = new Set([...held, ...wordsOf(logs.flatMap((log) => log.title ?? [])).filter((word) => theirs.has(word) || held.includes(word))].filter((word) => !KNOWN.test(word) && !saysClaim(word)));
  return reply.split(/(?<=[.!?])\s+/).filter((sentence) => {
    const asks = /\?\s*$/.test(sentence), said = sentence.toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/\s*[()\u2014\u2013]\s*|\s+-\s+/g, ", ").replace(/\s+/g, " ").replace(/,(?: ?,)+/g, ",").replace(/[ .!?,]+$/, "").trim().replace(NEUTRAL, "");
    const rest = said.replace(YES, "");
    if (rest.length > LONGEST || (rest !== said && !ABOUT_LOG.test(rest))) return false;
    const form = rest.replace(/[\p{L}%'-]+/gu, (word) => foods.has(word) ? "f" : word === "f" ? "?" : word).replace(/\bf(?: f)+\b/g, "f");
    if (!fits(form, asks) && !everyPart(form, /\s*[:;]\s+/, asks) && !everyPart(form, /\s*[,:;]\s+|\s+(?=(?:and|but|so) (?:i|tell|how|what|tap|send|use)\b)/, asks)) return false;
    // With no log, nothing is said to be logged.
    if (!logs.length) return !/\b(?:logged|put|added|counted|took)\b|\b(?:in|to|on|under|into) (?:(?:the|your|my|today) )*log\b/.test(form);
    // "Logged 200 g, tell me if it was more than 300 g" says one amount, and asks about the other. So does "It was 200 g, was it more?"
    const stated = rest.replace(/\bif\b(?:[^,:;]|,(?=\d))*/g, ""), acts = /\b(?:logged|put|added|used|assumed|took|counted|estimated|in (?:the|your) log)\b/.test(stated), told = asks && !acts ? stated.slice(0, Math.max(0, stated.search(/[,:;][^,:;]*$/))) : stated;
    return confirmed.includes(sentence) || (!acts || wholeNames(rest, logs)) && ((!acts && /^(?:a|an|one) /.test(told)) || rightAmounts(told, logs));
  }).join(" ");
}
