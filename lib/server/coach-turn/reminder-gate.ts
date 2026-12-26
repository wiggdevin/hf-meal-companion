/** A reminder is set only when the person asked for one, in their own words, and for a moment that is still to come (docs/specs/reminders.md). What the reply says about it is written here, from what is set. */
import { isoDays } from "@/lib/coach/actions/set-reminder";
import type { CoachActionInput } from "@/lib/coach/actions";
import { asksForReminder, asksToChange, declines, isPlainReminder, pointsAtSomething, speaksOfHarm, wordsNobodySaid } from "@/lib/coach/reminder-ask";
import { risksMedicine } from "@/lib/coach/reminder-medicine";
import { claimsChange, promisesReminder, withoutPromises, withoutReminderTalk } from "@/lib/coach/reminder-reply";
import { onlyTime, saysAgain, saysWhen } from "@/lib/coach/reminder-time";
import { wishesOf, withoutTheTask } from "@/lib/coach/reminder-wishes";
import { sourceIn } from "@/lib/coach/source";
import type { TurnStep } from "@/lib/coach/turn";
import { whenOf } from "@/lib/reminders/types";
import { errMsg } from "@/lib/server/coach-helpers";
import { asksForEvent } from "@/lib/server/coach-turn/calendar-claim";
import { beforeDeadline, LATE } from "@/lib/server/coach-turn/deadline";
import type { ModelEnv, ModelState } from "@/lib/server/coach-turn/model-state";
import type { OpenTurn } from "@/lib/server/coach-turn/types";
import { clockIn } from "@/lib/server/day-context";
import { localDateIn } from "@/lib/server/jobs";
import { lookAtDevices } from "@/lib/server/notification-devices";
import { remindersOn } from "@/lib/server/vapid";

type SetInput = Extract<CoachActionInput, { kind: "set_reminder" }>;
export type ReminderTurn = {
  actions: readonly CoachActionInput[]; reply: string;
  /** What they wrote now, and in the messages before. `coachSaid`: the last message of the coach. `about`: the name of what they asked about. */
  question: string; earlier: readonly string[]; coachSaid: string | null; about: string | null;
  /** The clock of the person: "2026-12-26" and "17:05". */
  today: string; time: string; zone: string;
  /** The model gets no second try. */ final: boolean;
};
export type ReminderVerdict = { actions: CoachActionInput[]; /** What the model has to put right. */ correction?: string; /** Said instead of the reminder that was not set. */ refusal?: string };

export const NOT_SET = "I have not set a reminder. Tell me what to remind you of, and when.";
export const NO_TIME = "When should I remind you?";
export const WHOSE_WORDS = "I have not set a reminder yet. What should it say? I use your own words.";
export const TOO_LATE = "I have not set a reminder, because that time is over. When should it come?";
export const IN_SETTINGS = "I cannot change or delete a reminder here. You can delete it in Settings › Reminders, and then ask me for a new one.";
export const NOT_THIS = "I have not set a reminder for this.";
const isSet = (action: CoachActionInput): action is SetInput => action.kind === "set_reminder";

/** The coach just asked them about a reminder, so what they write now can be the answer. */
export const asksAbout = (coachSaid: string | null): boolean => coachSaid !== null && ([NOT_SET, NO_TIME, WHOSE_WORDS, TOO_LATE].some((line) => coachSaid.includes(line))
  || (/\?|\b(?:tell|give) me\b/i.test(coachSaid) && /\b(?:remind\w*|what time|when|which (?:day|time)|set (?:it|one))\b/i.test(coachSaid)));

export function gateReminders(turn: ReminderTurn): ReminderVerdict {
  const { question, earlier, coachSaid, about, reply, today, time } = turn, recent = earlier.slice(-3).reverse();
  const asks = asksForReminder(question), answers = !asks && asksAbout(coachSaid) && recent.some(asksForReminder) && !declines(question);
  const asked = [...new Map(turn.actions.filter(isSet).map((one) => [JSON.stringify([one.text.toLowerCase(), one.time, one.date, one.weekdays]), one])).values()], others = turn.actions.filter((action) => !isSet(action)), promised = promisesReminder(reply, asks || answers), changed = claimsChange(reply);
  const changes = !asks && asksToChange(question);
  if (!asked.length && !promised && !changed && !changes) return { actions: others };
  const wrong = (refusal: string, why: string): ReminderVerdict =>
    turn.final ? { actions: others, refusal } : { actions: others, refusal, correction: `SYSTEM: ${why} Reply again with the whole final.` };
  // The new time of an old reminder would make a second one.
  if (changes || (!asks && changed)) return { actions: others, refusal: IN_SETTINGS };
  if (!asks && !answers) return promised || /\b(?:remind|forget|alarm|alert|notif)/i.test(question) ? wrong(NOT_SET, "They did not ask for a reminder, so set none and promise none.") : { actions: others };
  if (!asked.length) return wrong(NOT_SET, "Your reply promised a reminder, but `actions` has no set_reminder. Send it when they named a time. Otherwise ask for the time and promise nothing.");
  // "Remind me about that" and "can you remind me?" are about the message before.
  const request = [question, ...(answers ? recent : pointsAtSomething(question) || question.trim().split(/\s+/).length < 6 ? recent.slice(0, 1) : [])];
  if (!request.some(saysWhen)) return wrong(NO_TIME, "They named no time. Set no reminder and ask when it should come.");
  const named = onlyTime(request.find(saysWhen) ?? "");
  if (named && asked.some(({ time: set }) => set !== named)) return wrong(NOT_SET, `They named ${named} and no other time.`);
  if (asked.some(({ weekdays }) => weekdays?.length) && !request.some(saysAgain)) {
    return wrong(NOT_SET, "They asked for it once. Send the date and leave weekdays empty.");
  }
  const said = [question, ...earlier, ...(request.slice(0, 2).some(pointsAtSomething) ? [coachSaid ?? "", about ?? ""] : [])];
  const unsaid = [...new Set(asked.flatMap(({ text }) => wordsNobodySaid(text, said, request)))];
  if (unsaid.length) return wrong(WHOSE_WORDS, `A reminder has their own words only. These are not theirs, or they are missing: ${unsaid.join(", ")}.`);
  if (asked.some((one) => one.date !== undefined && `${one.date} ${one.time}` <= `${today} ${time}`)) {
    return wrong(TOO_LATE, `That time is over: it is ${time} on ${today} now. Send the next time that they can mean, or ask them.`);
  }
  return { actions: turn.actions.filter((action) => !isSet(action) || asked.includes(action)) };
}

/** `phones`: how many get the reminders of this account, or null when that is not known. */
export function reminderReply(actions: readonly SetInput[], { today, zone }: Pick<ReminderTurn, "today" | "zone">, phones: number | null): string {
  const said = (on: string) => new Intl.ListFormat("en-US").format([...new Set(actions.map(({ time, date, weekdays }) => {
    const when = whenOf({ time, date: date ?? null, days: isoDays(weekdays), zone }, { today, zone });
    return /^(?:Today|Tomorrow|Every)\b/.test(when) ? when[0].toLowerCase() + when.slice(1) : `${on}${when}`;
  }))]);
  return phones === 0 ? `I saved your reminder for ${said("")}. It cannot reach you yet, because reminders are off on every phone. Turn them on in Settings › Reminders.`
    : `I'll remind you ${said("on ")}.`;
}

/** Their day and time as they are now. The day in the prompt can be the day of the page that they look at. */
const nowOf = ({ now, tz }: OpenTurn["clock"]) => ({ today: localDateIn(tz, new Date(now)), time: clockIn(now, tz), zone: tz });
export function reminderGuidance({ question, clock }: OpenTurn, earlier: readonly string[]): string[] {
  if (!remindersOn() || ![question, ...earlier.slice(-3)].some(asksForReminder)) return [];
  const { today, time } = nowOf(clock), day = new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "UTC" }).format(new Date(`${today}T00:00:00Z`));
  return [`FOR A REMINDER: it is ${time} on ${day}, ${today} for them now.`];
}

/** "Put a reminder in my calendar" is for their calendar. "Remind me to put the party in my calendar" is not. */
const forCalendar = (wish: string): boolean => asksForEvent({ said: withoutTheTask(wish), reminds: true });
const forReminders = (wish: string): boolean => !forCalendar(wish) && (asksForReminder(wish) || asksToChange(wish));
/** The app reminds them itself. Without a key it cannot, and what is for their calendar is for calendar-claim.ts. One message can want both. */
export function remindsHere(said: string, cardShown: boolean, actions: readonly CoachActionInput[] = []): boolean {
  if (speaksOfHarm(said)) return true;
  if (!remindersOn()) return false;
  const wishes = wishesOf(said), calendar = wishes.some(forCalendar);
  return wishes.some(forReminders) || (!calendar && (actions.some(isSet) || !cardShown));
}
/** What they want beside a reminder, so that the answer to it is checked by itself. The whole message when it is about one thing. */
export function besideReminders(said: string): string {
  const wishes = wishesOf(said), rest = wishes.filter((wish) => !forReminders(wish));
  return rest.length < wishes.length && rest.length > 0 ? rest.join(". ") : said;
}

/** Runs on the last step of the model, before anything is checked or saved. Changes its actions and its words. */
export async function settleReminders(turn: OpenTurn, env: ModelEnv, state: ModelState, step: Extract<TurnStep, { kind: "final" }>, mayRetry: boolean): Promise<"retry" | "go on"> {
  const { question, clock, req, admin, userId } = turn, now = nowOf(clock);
  state.reminderSaid = state.reminderRefused = null;
  // Words like these need more than a line of ours, so what the coach says stays.
  if (speaksOfHarm(question) || step.actions?.some((action) => isSet(action) && (speaksOfHarm(action.text) || risksMedicine(action.text)))) {
    if (!step.actions?.some(isSet) && !promisesReminder(step.text)) return "go on";
    if (mayRetry && !state.reminderCorrected) {
      state.reminderCorrected = true; state.transcript.push("SYSTEM: Set no reminder for this and promise none. Answer what they wrote. Reply again with the whole final.");
      return "retry";
    }
    step.actions = step.actions?.filter((action) => !isSet(action));
    step.text = [withoutPromises(step.text), NOT_THIS].filter(Boolean).join(" ");
    return "go on";
  }
  if (!remindsHere(question, state.blocks.some((b) => b.kind === "calendar_events"), step.actions)) {
    step.actions = step.actions?.filter((action) => !isSet(action));
    return "go on";
  }
  const { actions, correction, refusal } = gateReminders({ ...now, actions: step.actions ?? [], reply: step.text, question, earlier: env.earlier ?? [],
    coachSaid: env.lastCoachMessage ?? null, about: sourceIn(req.text)?.title ?? null, final: !mayRetry || state.reminderCorrected });
  if (correction) { state.reminderCorrected = true; state.transcript.push(correction); return "retry"; }
  if (step.actions) step.actions = actions;
  const set = actions.filter(isSet);
  if (!set.length && !refusal) return "go on";
  let line = refusal;
  if (refusal) state.reminderRefused = refusal;
  if (set.length) {
    const phones = await beforeDeadline(() => lookAtDevices(admin, userId, null).then(({ others }) => others), turn.replyDeadlineAt)
      .catch((error: unknown) => { console.error("coach reminder phones failed", { error: errMsg(error) }); return null; });
    line = state.reminderSaid = reminderReply(set, now, phones === LATE ? null : phones);
  }
  const plain = isPlainReminder(question);
  if (plain) step.suggestions = [];
  step.text = [withoutReminderTalk(step.text, question, plain), line].filter(Boolean).join(" ");
  return "go on";
}
