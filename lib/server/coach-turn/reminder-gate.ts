/** A reminder is set only when the person asked for one, in their own words, and for a moment that is still to come (docs/specs/reminders.md). What the reply says about it is written here, from what is set. */
import { isoDays } from "@/lib/coach/actions/set-reminder";
import type { CoachActionInput } from "@/lib/coach/actions";
import { asksForReminder, isPlainReminder, pointsAtSomething, promisesReminder, saysAgain, saysWhen, speaksOfHarm, withoutReminderTalk, wordsNobodySaid } from "@/lib/coach/reminder-ask";
import { sourceIn } from "@/lib/coach/source";
import type { TurnStep } from "@/lib/coach/turn";
import { whenOf } from "@/lib/reminders/types";
import { errMsg } from "@/lib/server/coach-helpers";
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
  /** This server can send. */ on: boolean; /** The model gets no second try. */ final: boolean;
};
export type ReminderVerdict = { actions: CoachActionInput[]; /** What the model has to put right. */ correction?: string; /** Said instead of the reminder that was not set. */ refusal?: string };

export const REMINDERS_OFF = "I cannot send reminders yet, so I have not set one.";
export const NOT_SET = "I have not set a reminder. Tell me what to remind you of, and when.";
export const NO_TIME = "When should I remind you?";
export const WHOSE_WORDS = "I have not set a reminder yet. What should it say? I use your own words.";
export const TOO_LATE = "I have not set a reminder, because that time is over. When should it come?";
const isSet = (action: CoachActionInput): action is SetInput => action.kind === "set_reminder";

export function gateReminders(turn: ReminderTurn): ReminderVerdict {
  const { question, earlier, coachSaid, about, reply, today, time } = turn;
  const asked = turn.actions.filter(isSet), others = turn.actions.filter((action) => !isSet(action)), promised = promisesReminder(reply);
  if (!asked.length && !promised) return { actions: others };
  const wrong = (refusal: string, why: string): ReminderVerdict =>
    turn.final ? { actions: others, refusal } : { actions: others, refusal, correction: `SYSTEM: ${why} Reply again with the whole final.` };
  if (!turn.on) return { actions: others, refusal: REMINDERS_OFF };
  // They ask for one now, or they answer a question about the one that they asked for.
  const recent = earlier.slice(-3), wanted = asksForReminder(question) || (/\?\s*$/.test(coachSaid?.trim() ?? "") && recent.some(asksForReminder));
  if (!wanted) return promised ? wrong(NOT_SET, "They did not ask for a reminder, so set none and promise none.") : { actions: others };
  if (!asked.length) return wrong(NOT_SET, "Your reply promised a reminder, but `actions` has no set_reminder. Send it when they named a time. Otherwise ask for the time and promise nothing.");
  if (![question, ...recent].some(saysWhen)) return wrong(NO_TIME, "They named no time. Set no reminder and ask when it should come.");
  if (asked.some(({ weekdays }) => weekdays?.length) && ![question, ...recent].some(saysAgain)) {
    return wrong(NOT_SET, "They asked for it once. Send the date and leave weekdays empty.");
  }
  const pointed = [question, ...recent.slice(-1)].some(pointsAtSomething);
  const said = [question, ...earlier, ...(pointed ? [coachSaid ?? "", about ?? ""] : [])];
  const unsaid = [...new Set(asked.flatMap(({ text }) => wordsNobodySaid(text, said)))];
  if (unsaid.length) return wrong(WHOSE_WORDS, `A reminder has their own words only, and they did not say: ${unsaid.join(", ")}.`);
  if (asked.some((one) => one.date !== undefined && `${one.date} ${one.time}` <= `${today} ${time}`)) {
    return wrong(TOO_LATE, `That time is over: it is ${time} on ${today} now. Send the next time that they can mean, or ask them.`);
  }
  return { actions: [...turn.actions] };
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

/** Runs on the last step of the model, before anything is checked or saved. Changes its actions and its words. */
export async function settleReminders(turn: OpenTurn, env: ModelEnv, state: ModelState, step: Extract<TurnStep, { kind: "final" }>, mayRetry: boolean): Promise<"retry" | "go on"> {
  const { question, clock, req, admin, userId } = turn, now = nowOf(clock);
  // Words like these need an answer from a person, never a line of ours.
  if (speaksOfHarm(question)) { step.actions = step.actions?.filter((action) => !isSet(action)); return "go on"; }
  const { actions, correction, refusal } = gateReminders({ ...now, actions: step.actions ?? [], reply: step.text, question, earlier: env.earlier ?? [],
    coachSaid: env.lastCoachMessage ?? null, about: sourceIn(req.text)?.title ?? null, on: remindersOn(), final: !mayRetry || state.reminderCorrected });
  if (correction) { state.reminderCorrected = true; state.transcript.push(correction); return "retry"; }
  if (step.actions) step.actions = actions;
  const set = actions.filter(isSet);
  if (!set.length && !refusal) return "go on";
  let line = refusal;
  if (set.length) {
    const phones = await beforeDeadline(() => lookAtDevices(admin, userId, null).then(({ others }) => others), turn.replyDeadlineAt)
      .catch((error: unknown) => { console.error("coach reminder phones failed", { error: errMsg(error) }); return null; });
    line = state.reminderSaid = reminderReply(set, now, phones === LATE ? null : phones);
  }
  const plain = isPlainReminder(question);
  if (plain) step.suggestions = [];
  step.text = [plain ? "" : withoutReminderTalk(step.text), line].filter(Boolean).join(" ");
  return "go on";
}
