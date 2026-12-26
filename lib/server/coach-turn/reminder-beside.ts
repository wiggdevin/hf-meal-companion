/** One message can want a reminder and something else. What belongs to which, and what stays of the answer to the other wish (docs/specs/reminders.md). */
import { asksForReminder, asksToChange, sameWord, topicWords } from "@/lib/coach/reminder-ask";
import { asksToEnd, daysNamed, speaksOfReminders, tellsToChange } from "@/lib/coach/reminder-change";
import { namesMedicine } from "@/lib/coach/reminder-medicine";
import { claimsChange, claimsDone, helps, promisesReminder, sentences, timesIn, withoutReminderTalk } from "@/lib/coach/reminder-reply";
import { tidy } from "@/lib/coach/reminder-time";
import { beginsAnew, wishesOf, withoutTheTask } from "@/lib/coach/reminder-wishes";
import { asksForEvent } from "@/lib/server/coach-turn/calendar-claim";
import { namesOne, remindersNamed, type Known } from "@/lib/server/coach-turn/reminder-which";

/** "Put a reminder in my calendar" and "remove it from my calendar" are for their calendar. "Remind me to put the party in my calendar" is not. */
export function forCalendar(wish: string): boolean {
  const said = withoutTheTask(wish);
  return asksForEvent({ said, reminds: true }) || (/\b(?:calendar|agenda)\b/i.test(said) && !speaksOfReminders(said));
}
export const forReminders = (wish: string): boolean => !forCalendar(wish) && (asksForReminder(wish) || asksToChange(wish) || tellsToChange(wish));
/** What they want beside a reminder, so that the answer to it is checked by itself. The whole message when it is about one thing. */
export function besideReminders(said: string): string {
  const wishes = wishesOf(said), rest = wishes.filter((wish) => !forReminders(wish));
  return rest.length < wishes.length && rest.length > 0 ? rest.join(". ") : said;
}
/** What they say about the reminders that are there. "Cancel my stretch reminder and put a run in my calendar for tomorrow" says nothing about one day of it. "…, I am away tomorrow" does. */
export function aboutTheOld(said: string, known: Known): string {
  const wishes = wishesOf(said), own = wishes.filter((wish) => tellsToChange(wish) || asksToEnd(wish) || (namesOne(wish, known) && !asksForReminder(wish)) || !(beginsAnew(wish) || forCalendar(wish)));
  return own.length > 0 && own.length < wishes.length ? own.join(". ") : said;
}

const QUESTION = /\?\s*$|^(?:(?:and|also|so|ok|okay|please)\W+)*(?:what|which|when|where|who|why|how|is|are|do|does|did|can|could|should|may|will|would)\b(?! you\b)/i;
const otherQuestions = (question: string): string[] => wishesOf(question).filter((wish) => QUESTION.test(wish) && !forReminders(wish));
/** "Yes." and "It is at 1 pm." */
const SHORT = /^\W*(?:(?:yes|no|sure|of course|absolutely)\W*|(?:(?:yes|no)\W+)?(?:it|that)(?:['’]s| is) (?:at|for) \d(?:(?!\bnow\b)[^!?])*)$/i;
/** "Your yoga reminder comes at 6 pm", and so it does. */
function isSo(said: string, known: Known): boolean {
  const named = remindersNamed(said, known), times = timesIn(said), days = daysNamed(said);
  return named.length > 0 && times.length > 0 && !claimsChange(said) && !/\bI(?:['’]ll| will| have|['’]ve)\b/i.test(said)
    && named.some((one) => times.every((time) => time === one.time) && days.every((day) => one.days?.includes(day) ?? false));
}
/** "Check that the alarm sound is on in your phone": about reminders, and no word about one of theirs. */
const ofNone = (said: string, known: Known) => speaksOfReminders(said) && !remindersNamed(said, known).length && !timesIn(said).length && !promisesReminder(said) && !claimsDone(said);
/** The rest of a reply beside a line of ours. The answer to another question of theirs stays, however short it is. */
export const besideOurLine = (reply: string, question: string, only: boolean, known: Known): string => {
  const others = otherQuestions(question), ofReminders = others.some(speaksOfReminders);
  if (only || !others.length) return withoutReminderTalk(reply, question, only);
  return sentences(reply).filter((said) => SHORT.test(said) || (ofReminders && (isSo(said, known) || ofNone(said, known))) || withoutReminderTalk(said, question)).join(" ").trim();
};

export const LEFT_OUT = "I left out your other question. Please send it again by itself.";
/** "Taking it an hour later is fine": a word about a medicine that names none. */
const OF_TAKING = /\b(?:tak(?:e|es|ing|en)|took|dos(?:e|es|age|ing)|skip\w*|miss(?:ed|ing)?|mg|mcg|swallow\w*|half|double|stop\w*|safe(?:ly)?)\b/i;
/**
 * Beside a reminder for a medicine no word of the model about it stays. What answers another question of theirs does, when it has a word of
 * that question: "Does pad thai have peanuts? Also delete my 8 pm reminder." When nothing of the answer can stay, the reply says so.
 */
export function besideMedicine(reply: string, question: string): string {
  const asked = otherQuestions(question), others = wishesOf(question).filter((wish) => !forReminders(wish) && !namesMedicine(wish)), topics = others.flatMap(topicWords);
  const answers = (said: string) => !namesMedicine(said) && !OF_TAKING.test(said) && topicWords(said).some((word) => topics.some((other) => sameWord(word, other))) && withoutReminderTalk(said, question) !== "";
  const kept = sentences(tidy(reply)).filter((said) => helps(said, question) || answers(said));
  return [...kept, ...(asked.length && !kept.some(answers) ? [LEFT_OUT] : [])].join(" ");
}
