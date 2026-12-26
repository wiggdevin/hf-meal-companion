/** What a person says about the reminders that they have (docs/specs/reminders.md): do they want the list, one gone, or one another way? Words only, no model. */
import { ASSISTANT_NAME } from "@/lib/brand";
import { asksForReminder, CHANGE } from "@/lib/coach/reminder-ask";
import { anyOf, DAY, saysAgain, saysWhen, tidy } from "@/lib/coach/reminder-time";

/** Talks about reminders in any way: then the model gets the list of them. */
export const speaksOfReminders = (text: string): boolean => /\b(?:reminders?|reminding|alarms?|remind you)\b/i.test(text) || asksForReminder(text);

const SET = "(?:set|on|waiting|there|active|coming(?: up)?)", MEDICINE = "(?:medication|medicine|meds|pill)";
const LIST = new RegExp(`^(?:(?:hey|hi|ok|okay|please|and|so|coach|${ASSISTANT_NAME}|(?:can|could|would) you)[\\s,]+)*(?:`
  + `(?:what|which)(?: other)?(?: ${MEDICINE})? reminders? (?:do i have|have i (?:set|got)|are ${SET})|what are my(?: ${MEDICINE})? reminders|what(?:'s| is) on my reminders?(?: list)?|`
  + `(?:show|list|read|give|see|tell)(?: me)?(?: all)?(?: of)? (?:my|the)(?: ${MEDICINE})? reminders|do i have (?:any|a)(?: ${MEDICINE})? reminders?|(?:all )?my reminders|reminders)`
  + "(?: (?:set|waiting|now|right now|at the moment|coming up|please|list|again))*[\\s?.!]*$", "i");
/** The whole message asks for the list, and nothing else. */
export const asksForList = (text: string): boolean => LIST.test(tidy(text));

const KEEP = /\b(?:don'?t|do not|never) (?:\w+ )?(?:delete|remove|cancel|stop|end|clear|drop|forget)\b/gi;
const ENDS = anyOf("\\b(?:delet\\w*|remov\\w*|cancel\\w*|stop\\w*|end|clear|drop|turn(?:ed|ing)?\\b[^.?!\\n]*\\boff|scrap|ditch|erase|kill|get rid|rid of|no more|no longer|undo|instead|replace|not? need|(?:don'?t|do not) (?:need|want|remind))\\b");
/** Wants one gone. Without such words none is deleted. */
export const asksToEnd = (text: string): boolean => ENDS.test(tidy(text).replace(KEEP, " "));
/** Means more than one: "all of them", "both", "the 8 and the 9". */
export const meansSeveral = (text: string): boolean => /\b(?:all|both|every(?:thing| one)?|them|those|these|reminders|alarms|and|rest|others|any)\b/i.test(text);

const OTHERWISE = new RegExp(`\\b(?:${CHANGE}|instead|rather|actually|again|call it|rename|replace)\\b`, "i");
/** "Make it 9", "Fridays too", "call it yoga": enough to change the one that they talk about. */
export const wantsOtherwise = (text: string): boolean => OTHERWISE.test(text) || saysWhen(text) || saysDay(text);
/** "Remind me at 9 instead" is about the one that is there. "Remind me at 9 to stretch" is a new one. */
export const meansTheOld = (text: string): boolean => /\b(?:instead|rather|only|from now on|change|move|shift|switch|reschedule|postpone|delay|update|actually|again|same|not (?:at )?\d)\b/i.test(text);

const A_DAY = anyOf(`\\b${DAY}\\b`, "\\b(?:weekdays?|weekends?|days?|today|tonight|tomorrow|daily|weekly)\\b");
export const saysDay = (text: string): boolean => saysAgain(text) || A_DAY.test(text);
/** "Cancel tomorrow's reminder": one that comes every day would be gone for good. */
export const meansOneDay = (text: string): boolean => /(?<!\b(?:from|starting|start|beginning|since) )\b(?:today|tonight|tomorrow|this (?:morning|afternoon|evening|week|(?:mon|tues|wednes|thurs|fri|satur|sun)day)|(?:just|only) (?:this|for|once|one)|next time|this time)\b/i.test(text);
/** One that came again and again comes once from now on. */
export const meansOnce = (text: string): boolean => /\b(?:once|one time|a single time|no longer every|not every|instead of every|stop repeating)\b/i.test(text);
/** "Yes" to what the coach proposed: then its time and its days are theirs too. */
export const agrees = (text: string): boolean => /^\W*(?:yes|yeah|yep|yup|sure|ok(?:ay)?|please|do (?:it|that|so)|go ahead|correct|exactly|right|perfect|sounds good)\b/i.test(text);
