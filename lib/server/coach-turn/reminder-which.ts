/** Which of their reminders a message means: by the words in it and by its time. Words only, no model. Server only: the list of medicines is long. */
import { sameWord, topicWords } from "@/lib/coach/reminder-ask";
import { daysNamed, meansOneDay } from "@/lib/coach/reminder-change";
import { namesMedicine } from "@/lib/coach/reminder-medicine";
import { claimsChange, claimsGone, promisedTimes, promisedTopics, timesIn } from "@/lib/coach/reminder-reply";
import { CLOCK_WORD, tidy } from "@/lib/coach/reminder-time";
import type { Reminder } from "@/lib/reminders/types";

export type Known = ReadonlyMap<string, Reminder>;
const COMMAND = topicWords("change move shift push edit update reschedule switch delay postpone make set cancel delete remove stop clear drop end get turn keep leave lose quit disable mute pause forget rename call replace instead reminder reminders remind alarm alert want need please");
const A_MEDICINE = /\b(?:meds?|medications?|medicines?|pills?|tablets?|prescriptions?|doses?)\b/i;
const HOURS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];

/** The times by which they can mean one. "At 8" is 8 in the morning or in the evening. `moves`: only "my 8 am one" is then not the new time. */
function timesNamed(text: string, moves: boolean): string[] {
  const said = moves ? (text.match(new RegExp(`\\b(?:my|the|that) (?:\\d{1,2}(?:[:.]\\d{2})?(?: ?[ap]m| o'?clock)?|${CLOCK_WORD}|noon|midnight)\\b`, "gi")) ?? []).join(", ") : text;
  const loose = [...said.matchAll(new RegExp(`\\b(?:at|the|my|and) (\\d{1,2}|${CLOCK_WORD})(?::(\\d{2}))?(?! ?[ap]m\\b|:|\\d)\\b`, "gi"))].flatMap(([, hour, minute = "00"]) => {
    const of = HOURS.indexOf(hour.toLowerCase()) + 1 || Number(hour);
    return [of % 12, (of % 12) + 12].map((one) => `${String(one).padStart(2, "0")}:${minute}`);
  });
  return [...timesIn(said), ...loose, ...(/\b(?:noon|midday)\b/i.test(said) ? ["12:00"] : []), ...(/\bmidnight\b/i.test(said) ? ["00:00"] : [])];
}
/** What in the text fits each one, without those that another one fits better: "call mum" is not the one to call the bank. */
function fits(text: string, known: Known, { times = true, moves = false } = {}): Map<string, string[]> {
  const said = tidy(text), words = topicWords(said).filter((word) => !COMMAND.includes(word)), clocks = times ? timesNamed(said, moves) : [];
  const all = [...known.values()].map((one) => {
    const theirs = topicWords(one.text);
    return [one.id, [...words.filter((word) => theirs.some((other) => sameWord(word, other))), ...clocks.filter((time) => time === one.time), ...(A_MEDICINE.test(said) && namesMedicine(one.text) ? ["a medicine"] : [])]] as const;
  }).filter(([, found]) => found.length > 0);
  return new Map(all.filter(([, found]) => !all.some(([, more]) => found.every((part) => more.includes(part)) && more.some((part) => !found.includes(part)))).map(([id, found]) => [id, [...found]]));
}
/** Those that a sentence names by their words. */
export const remindersNamed = (text: string, known: Known): Reminder[] => [...fits(text, known, { times: false }).keys()].flatMap((id) => known.get(id) ?? []);
/** Names one by its words. */
export const namesOne = (text: string, known: Known): boolean => fits(text, known, { times: false }).size > 0;
/** "Delete stretch, yoga" names two. "My stretch reminder" names one, also when there are two of them. */
export const namesSeveral = (text: string, known: Known): boolean => new Set([...fits(text, known).values()].map((found) => found.join())).size > 1;

const EXCEPT = /\b(?:except(?: for)?|but (?:not|keep|my|the)|apart from|other than|besides|keep|not (?:the|my)|(?:don'?t|do not|never) (?:delete|cancel|remove|stop|end|change|touch))\b/i;
/** They named a reminder, and one of `ids` is not that one, or is one that has to stay. `before`: what was said last, for "cancel it". */
export function meansAnother(text: string, known: Known, ids: readonly string[], moves: boolean, before: readonly string[]): boolean {
  if (!ids.length) return false;
  const said = tidy(text), cut = EXCEPT.exec(said), wanted = cut ? said.slice(0, cut.index) : said, stays = cut ? fits(said.slice(cut.index + cut[0].length), known) : null;
  if (stays && ids.some((id) => stays.has(id))) return true;
  const named = [...fits(wanted, known, { moves }).keys()];
  if (named.length) return ids.some((id) => !named.includes(id));
  // "Cancel my 7 am reminder", and none comes at 7.
  if (!moves && timesIn(wanted).length) return true;
  const spoken = before.flatMap((one) => [...fits(one, known).keys()]);
  return spoken.length > 0 && ids.some((id) => !spoken.includes(id));
}
/** They named a reminder, or several, and one of those is not in `ids`. */
export function leavesOut(text: string, known: Known, ids: readonly string[], moves: boolean): boolean {
  const said = tidy(text), named = EXCEPT.test(said) ? [] : [...fits(said, known, { moves }).keys()];
  return named.length > 0 && !(namesSeveral(said, known) ? named.every((id) => ids.includes(id)) : named.some((id) => ids.includes(id)));
}
/** One day of it, or some of its days, and it comes on others too. `next`: its time and its days after the change. */
export function onlySomeDays(text: string, { days, time }: Reminder, next?: { time: string; days: readonly number[] | null }): boolean {
  if (!days) return false;
  if (meansOneDay(text)) return true;
  const named = daysNamed(text), kept = !next || (next.days?.every((day) => days.includes(day)) ?? false), same = kept && (!next || next.days?.length === days.length);
  // "Move it to 2 pm on Friday" says nothing about the end of the other days. "Only on Fridays" does.
  return named.length > 0 && !days.every((day) => named.includes(day)) && (same || (kept && next?.time !== time && !/\b(?:only|now|just|every|each)\b|days\b/i.test(text)));
}

const waits = ({ nextAt }: Reminder) => nextAt !== null;
/** "I'll remind you at 8:00 am" is true when one that waits comes then, and is about the same. */
export function promiseIsSo(reply: string, known: Known, mayBeVague: boolean): boolean {
  const waiting = [...known.values()].filter(waits), times = promisedTimes(reply), topics = promisedTopics(reply).flatMap(topicWords);
  const about = waiting.filter((one) => !topics.length || topics.some((word) => topicWords(one.text).some((other) => sameWord(word, other))));
  return about.length > 0 && (times.length ? times.every((time) => about.some((one) => one.time === time)) : mayBeVague);
}
/** One that the reply says is gone, and that is still there. "It moved to 9" is true when it comes at 9. */
export function stillThere(reply: string, question: string, known: Known): Reminder[] {
  if (!claimsChange(reply)) return [];
  const of = (text: string) => [...fits(text, known, { times: claimsGone(reply) }).keys()].flatMap((id) => known.get(id) ?? []).filter(waits);
  const named = of(reply).length ? of(reply) : of(question), times = timesIn(reply);
  return claimsGone(reply) ? named : named.filter((one) => times.length > 0 && !times.includes(one.time));
}
