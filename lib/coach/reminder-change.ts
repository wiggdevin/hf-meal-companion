/** What a person says about the reminders that they have (docs/specs/reminders.md): do they want the list, one gone, or one another way? Words only, no model. */
import { ASSISTANT_NAME } from "@/lib/brand";
import { asksForReminder, CHANGE, HELLO, topicWords } from "@/lib/coach/reminder-ask";
import { anyOf, DAY, saysAgain, saysDate, saysWhen, tidy, withoutTimes } from "@/lib/coach/reminder-time";

const NOUN = "(?:reminders?|alarms?)", NO_MORE = "(?:don'?t|do not|never|stop|quit) (?:ever )?remind(?:ing)? me\\b(?! (?:of|what|how|why)\\b)";
const SPEAKS = anyOf(`\\b(?:${NOUN}|reminding|remind you|(?:being|get|getting) reminded|asked? you to remind)\\b`, `\\b${NO_MORE}`);
/** Talks about reminders in any way: then the model gets the list of them. */
export const speaksOfReminders = (text: string): boolean => SPEAKS.test(tidy(text)) || asksForReminder(text);

const SET = "(?:set|on|waiting|there|active|coming(?: up)?)", MEDICINE = "(?:medication|medicine|meds|pill)";
const LIST = new RegExp(`^(?:(?:hey|hi|ok|okay|please|and|so|coach|${ASSISTANT_NAME}|(?:can|could|would) you)[\\s,]+)*(?:`
  + `(?:what|which|how many)(?: other)?(?: ${MEDICINE})? ${NOUN} (?:do i have|have i (?:set|got)|are ${SET})|what are my(?: ${MEDICINE})? ${NOUN}|what(?:'s| is) on my reminders?(?: list)?|`
  + "what am i (?:being|getting) reminded (?:of|about)|what (?:did i ask|have i asked) you to remind me(?: of| about)?|"
  + `(?:show|list|read|give|see|tell)(?: me)?(?: all)?(?: of)?(?: my| the)?(?: ${MEDICINE})? ${NOUN}|do i have (?:any|a)(?: ${MEDICINE})? ${NOUN}|(?:all )?my ${NOUN}|reminders)`
  + "(?: (?:set|waiting|now|right now|at the moment|coming up|please|list|again))*[\\s?.!]*$", "i");
/** The whole message asks for the list, and nothing else. */
export const asksForList = (text: string): boolean => LIST.test(tidy(text));

const ORDER = `(?:${CHANGE}|quit|disable|mute|pause|wipe|erase|undo|switch|turn|rename|get rid|take)`;
/** "Delete it", "can you cancel it?", "…, then move it": told to do it. "I set my alarm for 6" and "my reminders stopped" tell nothing. */
const TELLS = anyOf(`(?:^|[,.;:!?\\n]\\s*|\\b(?:and|then|please|just|now|(?<!\\bhow )(?:can|could|will|would) you|you can|(?:want|like|need)(?: you)? to|(?:possible|ok|okay|fine) to) )${ORDER}\\b`,
  `\\b${NO_MORE}`, `\\b(?:don'?t|do not|no longer) (?:need|want) (?:\\w+ ){0,4}${NOUN}\\b`);
const ASKING = new RegExp("^(?:(?:wait|hold on|hmm+|sorry|no|but)\\W+)*(?:why(?! (?:don'?t|not|won'?t|can'?t)\\b)|how(?! about\\b)|when|where|what(?! (?:about|if)\\b)|which|who|did|do i|does"
  + "|have (?:i|you|we)|has|was|were|are|am i|is(?! it (?:possible|ok|okay|fine)\\b))\\b", "i");
/** "Why did it stop?" and "wait, which one is that?" want an answer, and no reminder changed. "When I am away I need none, delete it" wants one gone. */
export const onlyAsks = (text: string): boolean => { const said = tidy(text).replace(HELLO, ""); return ASKING.test(said) && !TELLS.test(said); };

const KEEP = /\b(?:don'?t|do not|never) (?:\w+ )?(?:delete|remove|cancel|stop|end|clear|drop|forget)\b/gi;
const ENDS = anyOf("\\b(?:delet\\w*|remov\\w*|cancel\\w*|stop\\w*|end|clear|drop|(?:turn(?:ed|ing)?|switch(?:ed|ing)?|take)\\b[^.?!\\n]*\\boff|scrap|ditch|erase|wipe|kill|get rid|rid of|no more|no longer|done with|undo|instead|replace|not? need"
  + "|no (?:\\w+ ){0,3}(?:reminders?|alarms?)|quit|disable|mute|pause|skip|lose|forget (?:the|my|that|about)|(?:don'?t|do not|never) (?:ever )?(?:need|want|remind))\\b");
/** "Remind me to cancel my gym membership" ends no reminder. */
const TO_REMEMBER = /\bremind me (?:to|about|that)\b.*?(?=[.,;!?\n]|$|\b(?:and|then) (?:delete|cancel|remove|stop|drop)\b)/gi;
/** What they say beside the new reminder that they ask for. */
export const besideNew = (text: string): string => (asksForReminder(text) ? tidy(text).replace(TO_REMEMBER, " ") : tidy(text));
/** Wants one gone. Without such words none is deleted. */
export const asksToEnd = (text: string): boolean => ENDS.test(besideNew(text).replace(KEEP, " ")) || (asksForReminder(text) && /\binstead\b/i.test(text));
/** Right after "I'll remind you at 8", this is about that one. */
export const takesBack = (text: string): boolean => /\b(?:never ?mind|forget it|scrap (?:it|that))\b/i.test(text);
/** Told to change or end a reminder. An answer that does nothing then has to say so. */
export const tellsToChange = (text: string): boolean => {
  const said = tidy(text).replace(HELLO, "").replace(KEEP, " ");
  return SPEAKS.test(said) && TELLS.test(said) && !onlyAsks(said);
};
const NEW = new RegExp(`\\b(?:set|make|schedule|create|add|put)(?: up)? (?:my|the)\\b[^.?!\\n]{0,60}\\b${NOUN}\\b[^.?!\\n]{0,60} (?:for|at|to)\\b`, "i");
/** "Set my alarm for 7" can be a new one, and "set my stretch reminder to 9" one that is there. The model knows which are there. */
export const setsNew = (text: string): boolean => NEW.test(tidy(text)) && !onlyAsks(text);
/** Means more than one: "all of them", "both", "the 8 and the 9". */
export const meansSeveral = (text: string): boolean => /\b(?:all|both|every(?:thing| one)?|them|those|these|reminders|alarms|and|rest|others|any)\b/i.test(text);

const OTHERWISE = new RegExp(`\\b(?:${CHANGE}|instead|rather|actually|again|call (?:it|the|my)|rename|replace|should|i mean|i meant|once|[ap]m)\\b`, "i");
/** "Make it 9", "Fridays too", "call it yoga": enough to change the one that they talk about. */
export const wantsOtherwise = (text: string): boolean => OTHERWISE.test(text) || saysWhen(text) || saysDay(text);
const MOVES = /\b(?:instead|rather|only|from now on|change|move|shift|switch|reschedule|postpone|delay|update|actually|same|old one|not (?:at )?\d|(?:hours?|hrs?|min(?:ute)?s?|bit|little|much) (?:earlier|later|sooner))\b/i;
/** "On Sunday too": the days that are there stay. */
export const addsDays = (text: string): boolean => /\b(?:too|also|as well|add)\b/i.test(text) && saysDay(text) && !/\d/.test(text);
/** "Remind me at 9 instead" and "an hour later" change the one that is there. "Remind me at 9 to stretch" and "again at 9" are one more. */
export const movesTheOld = (text: string): boolean => MOVES.test(text) || addsDays(text);
/** Speaks of the one that is there, so its words are theirs. */
export const meansTheOld = (text: string): boolean => movesTheOld(text) || /\bagain\b/i.test(text);

const A_DAY = anyOf(`\\b${DAY}\\b`, "\\b(?:weekdays?|weekends?|days?|today|tonight|tomorrow|daily|weekly)\\b");
export const saysDay = (text: string): boolean => saysAgain(text) || A_DAY.test(text);
const FOR_NOW = anyOf("(?<!\\b(?:from|starting|start|beginning|since|as of) )\\b(?:today|tonight|tomorrow|(?:this|next|coming) (?:morning|afternoon|evening|night|week(?:end)?|month"
  + `|${DAY})|(?:just|only) (?:this|for|one)|(?:next|this) time|this once|${DAY}'s|while i|pause|skip(?! (?:the )?(?:weekends?|weekdays?|\\w+days)))\\b`,
  "\\b(?:until|till)\\b(?! (?:\\d{1,2}(?:[:.]\\d{2})?(?: ?[ap]m| o'?clock)?|noon|midnight)(?:\\W*$| (?:every|each|on)\\b))", "\\bfor (?:the rest of|(?:an?|one|the|this|the next|two|three|four|a few|a couple of|\\d+) (?:days?|weeks?|months?|while))\\b");
/** "Cancel tomorrow's reminder", "until January", "for a week": one that comes every day would be gone for good. */
export const meansOneDay = (text: string): boolean => FOR_NOW.test(tidy(text)) || saysDate(text);
/** One that came again and again comes once from now on. "Just this once" is one day of it. */
export const meansOnce = (text: string): boolean => /(?<!\bthis )\bonce\b|\b(?:one time|a single time|no longer every|not every|instead of every|stop repeating)\b/i.test(text);
const WEEK = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"], WEEKDAYS = [1, 2, 3, 4, 5];
/** The days that they name, as 1 (Monday) to 7. */
export const daysNamed = (text: string): number[] => [...new Set([
  ...[...tidy(text).matchAll(/(?:\b(mon|tues|wednes|thurs|fri|satur|sun)days?|(?:^|on |every |each |and |[,/&] ?)(mon|tues?|wed|thu(?:rs?)?|fri|sat|sun))\b/gi)].map(([, long, short]) => WEEK.indexOf((long ?? short).slice(0, 3).toLowerCase()) + 1),
  ...(/\bweekdays?\b/i.test(text) ? WEEKDAYS : []), ...(/\bweekends?\b/i.test(text) ? [6, 7] : []),
])];
/** "Yes" to what the coach proposed: then its time and its days are theirs too. */
export const agrees = (text: string): boolean => /^\W*(?:yes|yeah|yep|yup|sure|ok(?:ay)?|please|do (?:it|that|so)|go ahead|correct|exactly|right|perfect|sounds good)\b/i.test(text);

const USUAL = new Set(topicWords("hm hmm oh ah um hey hi hello yes yeah yep no nope ok okay sure not never mind sorry wait thanks thank mean meant want need like just only once twice first second third fourth fifth last ones both all everything every each other others another rest old new "
  + "same early earlier late later sooner better instead rather actually again too also still well half hour hours minute minutes min mins bit little clock number none nothing any anymore longer more please one two three four five reminder reminders reminding alarm alarms alert "
  + "change changed move shift push edit update reschedule switch delay postpone make set cancel delete remove stop clear drop end rid turn undo quit disable mute pause wipe erase lose forget scrap ditch replace rename call should would could can will so if but"));
const MEALTIME = /\b(?:before|after|at|with|around) (?:my )?(?:breakfast|lunch|dinner|supper|bed(?:time)?|work)\b/gi;
/** Has no word of its own: "make it 9", "the second one", "an hour earlier please". "Log 2 eggs at 9" is about eggs. */
export const addsNothing = (text: string): boolean => topicWords(withoutTimes(tidy(text).replace(MEALTIME, " "))).every((word) => USUAL.has(word));
/** "Make it 9, I want to sleep longer". */
export const pointsAtOne = (text: string): boolean => new RegExp(`\\b${ORDER} (?:it|that|them|this|those|both|all)\\b(?! from\\b)`, "i").test(text);
