/** What a person and the assistant say about reminders (docs/specs/reminders.md): did they ask for one, are the words their own, and is one promised? Words only, no model. */
import { ASSISTANT_NAME } from "@/lib/brand";

const ASKS = new RegExp([
  "\\bremind me\\b(?! (?:what|which|who|whose|where|why|how|if|whether)\\b)", "\\b(?:reminders?|reminded|notify|notifications?|alarm|alert me|ping me|nudge me|buzz me|wake me)\\b",
  "\\b(?:don['’]?t|do not|never) let me forget\\b", "\\bso (?:that )?i (?:don['’]?t|do not) forget\\b", "\\bmake sure (?:that )?i (?:remember|(?:don['’]?t|do not) forget)\\b",
  "\\b(?:tell|message|text) me (?:at|on|in|when|every|again|today|tonight|tomorrow)\\b",
].join("|"), "i");
const ASKS_FOR_NONE = /\b(?:don['’]?t|do not|stop|no|without)(?: \w+)? (?:remind(?:ers?|ing)?|notif\w+|alarms?)\b/i;
export const asksForReminder = (text: string): boolean => ASKS.test(text) && !ASKS_FOR_NONE.test(text);
/** Talks about reminders in any way: then the model gets the list of them. */
export const speaksOfReminders = (text: string): boolean => /\b(?:remind\w*|notif\w+|alarms?)\b/i.test(text) || ASKS.test(text);
const LIST = new RegExp(`^(?:(?:hey|hi|ok|okay|please|and|so|coach|${ASSISTANT_NAME}|(?:can|could|would) you)[\\s,]+)*(?:`
  + "(?:what|which)(?: other)? reminders? (?:do i have|have i (?:set|got)|are (?:set|on|waiting|there|active|coming(?: up)?))|what are my reminders|what(?:['’]s| is) on my reminders?(?: list)?|"
  + "(?:show|list|read|give|see|tell)(?: me)?(?: all)?(?: of)? (?:my|the) reminders|do i have (?:any|a) reminders?|(?:all )?my reminders|reminders)"
  + "(?: (?:set|waiting|now|right now|at the moment|coming up|please|list|again))*[\\s?.!]*$", "i");
/** The whole message asks for the list, and nothing else. */
export const asksForList = (text: string): boolean => LIST.test(text.trim());
/** Wants one gone or another way. Without such words none is deleted. */
export const asksToEnd = (text: string): boolean => /\b(?:delet\w*|remov\w*|cancel\w*|stop\w*|end|off|clear|drop|forget|never ?mind|undo|get rid|no more|no longer|skip|not? need|(?:don['’]?t|do not) (?:need|want|remind)|without|instead|rid of)\b/i.test(text);
/** Anything that says when: "at 5", "tomorrow morning", "in an hour", "after lunch". */
const WHEN = /\d|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|half|quarter|noon|midday|midnight|(?:to)?night|morning|afternoon|evening|hours?|hourly|minutes?|breakfast|lunch|dinner|supper|bed(?:time)?|wake|later|soon|before|after|same time)\b/i;
export const saysWhen = (text: string): boolean => WHEN.test(text);
/** "Every day", "on Mondays", "each morning". Without such words a reminder comes once. */
const AGAIN = /\b(?:every|each|daily|nightly|weekly|weekdays?|weekends?|(?:mon|tues|wednes|thurs|fri|satur|sun|to)?days|mornings|afternoons|evenings|nights|always|regular(?:ly)?|repeat\w*|recurring|(?:a|per) (?:day|week)|habit|from now on)\b/i;
export const saysAgain = (text: string): boolean => AGAIN.test(text);
/** Never put on a phone as a reminder, whoever asked for it. */
export const speaksOfHarm = (text: string): boolean => /\b(?:kill|hurt|harm|cut|starve|hang|poison) myself\b|\bsuicid|\bend (?:my life|it all)\b|\boverdos|\bself[- ]?harm/i.test(text);

const REQUEST = new RegExp(`^(?:(?:hey|hi|ok|okay|please|and|also|coach|${ASSISTANT_NAME})[\\s,]+)*(?:(?:can|could|will|would) you )?(?:please )?`
  + "(?:remind me|(?:set|add|make|create)(?: me)?(?: up)? (?:a|an|another|my)(?: \\w+)? reminder)\\b\\s*(?=(?:to|about|that|of|for|at|on|in|every|each|today|tonight|tomorrow)\\b)", "i");
const ADVICE = /\b(?:(?:should|can|could|may|must|do|am) i|if i|how (?:much|many|long|often)|what|which|whether|is it)\b/i;
/**
 * The whole message is one request for a reminder: "remind me to take my ibuprofen at 8 p.m. every day". It asks nothing about the
 * medicine, so it needs no doctor. "Remind me how much ibuprofen I can take" does.
 */
export function isPlainReminder(message: string): boolean {
  const text = message.trim().replace(/\b([ap])\.m\b\.?/gi, "$1m"), request = REQUEST.exec(text);
  return request !== null && !/[?!;\n]\s*\S|\.\s+\S/.test(text) && !ADVICE.test(text.slice(request[0].length)) && !speaksOfHarm(text);
}

const SMALL = new Set(("a an the to of for and or in on at by with from about my your our his their me you i we us it its is are be been do does don t not no this that these those them "
  + "up out off down back again then now please time am pm take get have go start remember some any all").split(" "));
const NUMBERS: Record<string, string> = { one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", ten: "10", eleven: "11", twelve: "12" };
const wordsIn = (text: string) => text.normalize("NFKC").toLowerCase().replace(/['’]s\b/g, "").match(/\d+(?:[.,:]\d+)*|\p{L}+/gu) ?? [];
/** "Stretches", "stretching" and "stretch" are one word here. */
const root = (word: string) => NUMBERS[word] ?? (word.length > 3 ? word.replace(/(?:ies|ing|ed|es|s|y|e)$/, "") : word).replace(/(\p{L})\1$/u, "$1");
/** The words of a reminder that nobody said. A number counts as a word, so no amount gets in. */
export function wordsNobodySaid(text: string, said: readonly string[]): string[] {
  const known = new Set(said.flatMap(wordsIn).map(root));
  return [...new Set(wordsIn(text))].filter((word) => !SMALL.has(word) && !known.has(root(word)));
}
/** "Remind me about that": the words are then in the message before, or in the name of what they have open. */
export const pointsAtSomething = (text: string): boolean => /\b(?:it|this|that|these|those|them)\b/i.test(text);

const PROMISE = new RegExp([
  "\\bi(?:['’]ll| will) (?:remind|notify|alert|ping) you\\b(?! (?:that|what|how|why|of)\\b)", "\\breminder (?:is|has been|was) (?:now )?(?:set|saved|created|added|scheduled)\\b", "\\breminder set\\b",
  "(?:^\\W*|\\bi(?:['’]ve| have| just)? )(?:set|added|created|scheduled|saved)(?: up)? (?:a|an|the|your|that)(?: \\w+)? reminder\\b", "\\byou(?:['’]ll| will) get a (?:reminder|notification)\\b",
].join("|"), "i");
const sentences = (reply: string) => reply.replace(/\b([ap])\.m\b\.?/gi, "$1m").split(/(?<=[.!?])\s+|\n+/).filter((said) => said.trim());
/** Says that one is set or will come. "Tell me a time and I'll remind you" and "Shall I set a reminder?" promise nothing yet. */
export const promisesReminder = (reply: string): boolean => sentences(reply)
  .some((said) => PROMISE.test(said) && !/\?\s*$/.test(said) && !/\b(?:if|once you|when(?:ever)? you|tell me|say|give me)\b/i.test(said));
/** The rest of a reply, without what it says about reminders. */
export const withoutReminderTalk = (reply: string): string => sentences(reply)
  .filter((said) => !/\b(?:remind\w*|notif\w+|alarms?)\b|^\W*(?:ok(?:ay)?|sure|done|got it|all set|(?:it|that|that one)(?:['’]s| is) (?:gone|deleted|set|done|changed))\W*$/i.test(said)).join(" ").trim();
