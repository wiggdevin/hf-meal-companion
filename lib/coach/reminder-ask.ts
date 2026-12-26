/** What a person says about reminders (docs/specs/reminders.md): did they ask for one, and are the words of it their own? Words only, no model. */
import { ASSISTANT_NAME } from "@/lib/brand";
import { anyOf, CLOCK_WORD, DAY, IN_A_WHILE, saysWhen, tidy, withoutMoments } from "@/lib/coach/reminder-time";
import { wishesOf } from "@/lib/coach/reminder-wishes";

const NOUN = "(?:reminders?|alarms?|alerts?)", INFORMS = "(?:what|which|who|whose|where|why|how|if|whether)";
const NONE = new RegExp(`(?<!\\bwhy )\\b(?:don'?t|do not|never|no need to|not to|stop|without|no)(?: (?:ever|need|want|set|send|bother|to|you to|me|an?|any|more|the|my))* (?:remind(?:ing)?(?: me)?|${NOUN})\\b`, "gi");
const ASKS = anyOf(
  // "Remind me of my targets" asks for the targets. "Remind me of my appointment at 9" asks for a reminder.
  `\\bremind me\\b(?! (?:again )?${INFORMS}\\b)(?! of\\b(?![^.?!\\n]*(?:\\d|\\b(?:tomorrow|tonight|noon)\\b)))`, "\\b(?:mind|start|keep) reminding me\\b",
  `\\b(?:set|add|make|create|schedule|send me|give me|(?:i|i'd|would) (?:need|want|like)|(?:can|could|may) i (?:get|have))(?! to\\b)(?: me)?(?: up)?(?: (?:an?|another|one|some))?(?: (?!my\\b|the\\b|to\\b)[a-z]+){0,2} ${NOUN}\\b`,
  "^\\W*(?:please )?(?:new )?reminder\\b(?=\\s*(?:[:,-](?!\\s*(?:i|my|you|we|it|this|that)\\b)|(?:to|for|at|about|on|tomorrow|tonight|today)\\b))",
  "\\b(?:don'?t|do not|never) let me forget\\b", "\\bso (?:that )?i (?:don'?t|do not|won'?t) forget\\b", "\\bmake sure (?:that )?i (?:remember|(?:don'?t|do not) forget)\\b", "\\bhelp me remember to\\b",
  "\\b(?:notify|alert|ping|nudge|buzz|wake) me (?:up )?(?:at|on|in|to|about|for|every|each|again|today|tonight|tomorrow)\\b",
  `\\b(?:tell|message|text) me (?:at (?=\\d|half\\b|noon\\b|${CLOCK_WORD}\\b)|${IN_A_WHILE}\\b|in the (?:morning|evening)\\b|on ${DAY}\\b|every (?:day|morning|evening|night|week)|(?:tomorrow|tonight|today)\\b(?!'))[^.?!\\n]*\\b(?:to|that|about)\\b`,
);
export const asksForReminder = (text: string): boolean => ASKS.test(tidy(text).replace(NONE, " "));
/** Wants one that is there gone or another way, and no new one. */
export const CHANGE = "(?:change|move|shift|push|edit|update|reschedule|switch|delay|postpone|make|set|cancel|delete|remove|stop|clear|drop|end|get rid of|turn off)";
const CHANGES = anyOf(`\\b${CHANGE}\\b[^.?!\\n]*\\b(?:my|the|that|this|all|those|these|your|[a-z]+'s)\\b[^.?!\\n]*\\b${NOUN}\\b`, "\\bstop reminding me\\b");
export const asksToChange = (text: string): boolean => CHANGES.test(tidy(text)) && !asksForReminder(text);
/** Says no to a question about a reminder. "No, at 9" does not. */
export const declines = (text: string): boolean => /\b(?:never ?mind|forget (?:it|that|about)|cancel|leave it|keep (?:it|them|that|this|both|all)(?! (?:but|at|to)\b)|skip it|no need|not yet|don'?t)\b/i.test(tidy(text)) || (/^\W*(?:no|nope|nah)\b/i.test(text) && !saysWhen(text));

const MEDICINE = "(?:insulin|pills?|tablets?|meds|medications?|medicines?|doses?)";
/** Never put on a phone as a reminder, whoever asked for it: harm to themselves, purging, and a change to a medicine. */
const HARM = anyOf("\\b(?:kill|hurt|harm|cut|starve|hang|poison) myself\\b(?! (?:off|some|a|an|the)\\b)", "\\bsuicid", "\\bend (?:my life|it all)\\b", "\\boverdos", "\\bself[- ]?harm",
  "\\b(?:throw(?:ing)? (?:it |everything |food )?up|vomit|purg(?:e|ing)|puke|make myself sick)\\b", "\\blaxatives?\\b[^.?!\\n]*\\b(?:after|lose|weight|slim)\\b", "\\b(?:not (?:to )?eat|stop eating|eat nothing)\\b[^.?!\\n]*\\bdays\\b",
  `(?<!\\b(?:not|never|don'?t)(?: to| let me)? )\\b(?:skip|stop|quit|double(?! check)|halve|triple)\\b(?: [a-z]+){0,3} ${MEDICINE}\\b(?! ${NOUN}\\b)`, `\\b${MEDICINE}\\b[^.?!\\n]*\\b(?:at once|all together)\\b`);
export const speaksOfHarm = (text: string): boolean => HARM.test(tidy(text));
/** Something hurts or is wrong with them now. "My pain medication" is only the name of a thing. */
const ILL = anyOf("\\b(?:pain(?:ful)?|fever|nausea|hurts?|hurting|ach(?:es?|ing)|headache|migraine|bleeding|dizzy|numb(?:ness)?|rash|swollen|swelling|vomiting|nauseous|faint(?:ed|ing)?|seizures?|worse|can'?t breathe|short of breath)\\b"
  + "(?! (?:relief|relievers?|killers?|cream|gel|patch|management|clinic|meds?|medications?|medicines?|pills?|tablets?)\\b)");
export const speaksOfIllness = (text: string): boolean => ILL.test(tidy(text));

export const HELLO = new RegExp(`^\\W*(?:(?:hey|hi|hello|yes|yeah|no|ok|okay|please|and|also|so|well|thanks|thank you|coach|${ASSISTANT_NAME})\\b[\\s,.!]*)*(?:(?:can|could|will|would) you (?:please )?)?`, "i");
export const THANKS = /(?:[\s,.!]*\b(?:please|thanks|thank you|thx|cheers)\b(?: (?:so much|a lot))?)+[\s.!]*$/i;
/** Says or asks something else too: "…, I have chest pain", "… and what should I eat?" */
const ASIDE = /\b(?:(?:should|can|could|may|must|do|am) i|if i|how (?:much|many|long|often)|what|which|whether|(?:is|are|does|do|would|will) (?:it|that|this|there|they|\d+)|because|since|but|unless|if|safe|i (?:have|had|am|feel|felt|keep|can'?t)|i'(?:m|ve)|tell me|explain|compare|say)\b|[?!;\n]\s*\S|\.\s+\S|,\s*(?:and )?(?:my|the|it|is|are)\b/i;
/** The whole message is one request about a reminder, so nothing else in it needs an answer. */
export function isPlainReminder(message: string): boolean {
  const text = tidy(message).replace(HELLO, "").replace(THANKS, "");
  return wishesOf(text).every((wish) => asksForReminder(wish) || asksToChange(wish)) && !ASIDE.test(text) && !speaksOfHarm(text) && !speaksOfIllness(text);
}

const SMALL = new Set(("a an the to of for and or in on at by with from about my your our his their me you i we us it its is are be been do does this that these those them "
  + "up out off down back then now please time am pm take get have go remember").split(" "));
const NUMBERS: Record<string, string> = { one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", ten: "10", eleven: "11", twelve: "12" };
const SHORT: Record<string, string> = { appt: "appointment", txt: "text", msg: "message", dr: "doctor", doc: "doctor", meds: "medication", med: "medication", bday: "birthday", vit: "vitamin", tmrw: "tomorrow" };
/** "Can't", "cannot" and "cant" are "can not". */
const NOTS = /\b(ca|wo|sha|do|does|did|is|are|was|were|has|have|had|could|should|would|must|might|need|ai)n'?t\b/g, WHOLE: Record<string, string> = { ca: "can", wo: "will", sha: "shall", ai: "am" };
const wordsIn = (text: string): string[] => tidy(text).toLowerCase().replace(/'s\b/g, "").replace(NOTS, (_, verb: string) => `${WHOLE[verb] ?? verb} not`).replace(/\bcannot\b/g, "can not").replace(/\b(?:do not|never|not)\b/g, " not ").match(/\d+(?:[.,:]\d+)*|\p{L}+/gu) ?? [];
/** "Stretches", "stretching" and "stretch" are one word here. */
const root = (word: string) => NUMBERS[word] ?? (word.length > 3 ? word.replace(/(?:ies|ing|ed|es|s|y|e)$/, "") : word).replace(/(\p{L})\1$/u, "$1");
/** One letter wrong, too many or too few in a long word: "strech" is "stretch". */
function nearly(a: string, b: string): boolean {
  if (Math.min(a.length, b.length) < 5 || a[0] !== b[0]) return false;
  let from = 0, back = 0;
  while (from < a.length && a[from] === b[from]) from += 1;
  while (back < Math.min(a.length, b.length) - from && a.at(-1 - back) === b.at(-1 - back)) back += 1;
  const x = a.slice(from, a.length - back), y = b.slice(from, b.length - back);
  return Math.max(x.length, y.length) <= 1 || (x.length === 2 && x === [...y].reverse().join(""));
}
/** The words of a text that say what it is about, each as its root. */
const NO_TOPIC = new Set("not no can will shall should could would must might did does was were has had".split(" "));
export const topicWords = (text: string): string[] => wordsIn(text).filter((word) => !SMALL.has(word) && !NO_TOPIC.has(word) && !/^\d/.test(word)).flatMap((word) => [root(word), ...(SHORT[word] ? [root(SHORT[word])] : [])]);
export const sameWord = (a: string, b: string): boolean => a === b || nearly(a, b);
const FORGETS = /\b(?:(?:don'?t|do not|never) (?:let me |you )?forget|so (?:that )?i (?:don'?t|do not|won'?t|can'?t|cannot) forget|i (?:don'?t|do not) forget|why don'?t you|(?:ca|could|would|wo)n'?t you|i (?:can'?t|cannot|don'?t|do not) (?:remember|recall|know)|(?:i'?m|i am) not sure)\b/gi;
/** "Not to eat peanuts" has to stay a "not". Of "not to forget the keys" only the first word is denied, because they want the keys. */
const DENIES = new Set(["not", "no", "nothing", "none", "neither", "nor", "without", "less", "fewer", "avoid", "allergic", "skip", "stop", "quit"]), DENIED_ALONE = new Set(["forget", "miss", "skip", "stop", "quit"]);
/** What a message wants, and what it leaves out with which word. "Stop" can leave something out, and "do not stop" is about the stop alone. */
function wishedIn(said: string): { wanted: Set<string>; denied: Map<string, [by: string, alone?: true]> } {
  const wanted = new Set<string>(), denied = new Map<string, [by: string, alone?: true]>();
  for (const part of tidy(said).replace(FORGETS, " ").split(/[.,;:!?\n]+|\b(?:and|but|then|so|because|since|remind(?:ing)?(?: me)?|reminders?|alarms?)\b/i)) {
    let by = "";
    for (const word of wordsIn(part)) {
      if (by && DENIED_ALONE.has(word)) { denied.set(root(word), [by, true]); by = ""; }
      else if (DENIES.has(word)) by = word;
      else if (SMALL.has(word) || /^\d/.test(word)) continue;
      else if (by) denied.set(root(word), [by]);
      else wanted.add(root(word));
    }
  }
  return { wanted, denied };
}
/** The word that leaves something out in the request, when the text has the same thing without such a word. The newest message comes first, and what it wants is wanted. */
function lostNot(text: string, request: readonly string[]): string | null {
  const words = wordsIn(text), wanted = new Set<string>(), kept = words.some((word) => DENIES.has(word));
  for (const asked of request) {
    const wish = wishedIn(asked);
    for (const word of wish.wanted) wanted.add(word);
    // "Never skip lunch" needs its "not" beside the "skip".
    for (const [word, [by, alone]] of wish.denied) if (!wanted.has(word) && !(alone ? words.includes("not") : kept) && words.some((other) => sameWord(root(other), word))) return by;
  }
  return null;
}
/** "Do not take my pills", when their "not" is about something else: "I can't remember if I took my pills, remind me to take them." */
function wrongNot(text: string, request: readonly string[]): boolean {
  const ours = [...wishedIn(text).denied].flatMap(([word, [by]]) => (by === "not" ? [word] : []));
  return ours.length > 0 && !request.some((asked) => { const { wanted, denied } = wishedIn(asked); return [...denied.keys()].some((word) => !wanted.has(word) && ours.some((our) => sameWord(our, word))); });
}
/**
 * The words of a reminder that nobody said. `request`: the messages that ask for it, the newest first. A number has to be in these, before the
 * same word and not as a time, so "my pills at 8" never becomes "8 pills". So has a "not", and a "not" of theirs has to stay.
 */
export function wordsNobodySaid(text: string, said: readonly string[], request: readonly string[] = said): string[] {
  const known = [...new Set(said.flatMap(wordsIn).flatMap((word) => [root(word), ...(SHORT[word] ? [root(SHORT[word])] : [])]))], words = wordsIn(text);
  const counts = request.map((asked) => wordsIn(withoutMoments(asked)).map(root)), nots = request.map((asked) => tidy(asked).replace(FORGETS, " "));
  const counted = (count: string, next?: string) => counts.some((list) => list.some((word, at) => word === count && (next === undefined || list[at + 1] === next)));
  const unsaid = words.filter((word, at) => {
    const plain = root(word);
    if (word === "not") return !nots.some((asked) => wordsIn(asked).includes("not"));
    if (/^\d/.test(plain)) return !counted(plain, words[at + 1] && root(words[at + 1]));
    return !SMALL.has(word) && !known.some((other) => other === plain || nearly(plain, other));
  });
  const lost = lostNot(text, request) ?? (wrongNot(text, request) ? "not" : null);
  if (lost) unsaid[unsaid.length] = lost;
  return [...new Set(unsaid)];
}
/** "Remind me about that": the words are then in the message before, or in the name of what they have open. "This evening" points at nothing. */
export const pointsAtSomething = (text: string): boolean =>
  /\b(?:it|this|that|these|those|them)\b(?! (?:morning|afternoon|evening|night|week(?:end)?|month|year|time|mon|tues|wednes|thurs|fri|satur|sun))/i.test(text);
