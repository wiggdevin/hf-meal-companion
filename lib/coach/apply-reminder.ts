"use client";
/** A reminder from a chat is set, changed and deleted through the same address as in Settings. A new one has the id of the action, so a card that runs twice sets one. */
import type { CoachAction } from "@/lib/coach/actions";
import type { ReminderCopy } from "@/lib/coach/actions/set-reminder";
import { isoDays, REMINDER_GONE, reminderCopy, zoneOf } from "@/lib/coach/actions/shared";
import type { ApplyContext, ApplyResult, UndoOutcome, UndoToken } from "@/lib/coach/apply-shared";
import { accountHandle, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import { remindersRequest } from "@/lib/reminders/request";
import { REMINDERS_MAX, type Reminder, type RemindersAnswer, type ReminderSetStatus } from "@/lib/reminders/types";

type SetAction = Extract<CoachAction, { kind: "set_reminder" }>;
type SetToken = Extract<UndoToken, { kind: "set_reminder" }>;
type DeleteAction = Extract<CoachAction, { kind: "delete_reminder" }>;
type DeleteToken = Extract<UndoToken, { kind: "delete_reminder" }>;
type SetAnswer = RemindersAnswer & { status: ReminderSetStatus };
const NOT_SET: Record<Exclude<ReminderSetStatus, "set">, string> = {
  past: "That time is over. Ask for a later one.", full: `${REMINDERS_MAX} reminders are waiting already. Delete one in Settings › Reminders, then try again.`,
};
export const ON_NO_PHONE = "Reminders are off on this phone. Turn them on in Settings › Reminders, or it will not come.";
export const ON_ANOTHER_PHONE = "It comes to your other phone or browser. Reminders are off on this one.";

const set = (h: AccountHandle, reminder: ReminderCopy) => remindersRequest<SetAnswer>(h, "", "POST", reminder);
const reasonOf = (error: unknown) => { rethrowAccountChanged(error); return error instanceof Error && !(error instanceof TypeError) ? error.message : "That did not save. Try again."; };

/** It is set. Whether this phone shows it is a second question, and no answer to that changes the first. */
async function onThisPhone(h: AccountHandle, key: string): Promise<{ shows: boolean; others: number } | null> {
  try {
    const { lookHere, phoneCannot } = await import("@/lib/reminders/phone"), { here, others } = await lookHere(h, key);
    return { shows: here && !phoneCannot(), others };
  } catch (error) { rethrowAccountChanged(error); return null; }
}
export async function applySetReminder(action: SetAction, ctx: Pick<ApplyContext, "tz" | "account">): Promise<ApplyResult> {
  const h = ctx.account ?? accountHandle(), { was } = action, id = was?.id ?? action.actionId;
  try {
    const { status, key, reminders } = await set(h, { id, text: action.text, time: action.time, date: action.date ?? null, days: isoDays(action.weekdays), zone: zoneOf(action, was, ctx.tz) });
    if (status !== "set") return { status: "failed", reason: NOT_SET[status] };
    const phone = key ? await onThisPhone(h, key) : null, left = reminders.find((r) => r.id === id);
    return { status: "applied", token: { kind: "set_reminder", id, ...(was && { was }), ...(left && { left: reminderCopy(left) }) }, ...(phone && !phone.shows && { notices: [phone.others ? ON_ANOTHER_PHONE : ON_NO_PHONE] }) };
  } catch (error) { return { status: "failed", reason: reasonOf(error) }; }
}
const PAST = "Its time is over, so it cannot come back.";
/** Sets one again as it was. A moment that has gone by does not come back. */
async function setAgain(h: AccountHandle, reminder: ReminderCopy): Promise<void> {
  const { status } = await set(h, reminder);
  if (status !== "set") throw new Error(status === "past" ? PAST : NOT_SET.full);
}
const list = async (h: AccountHandle) => (await remindersRequest<RemindersAnswer>(h, "")).reminders;
const same = (a: ReminderCopy, b: ReminderCopy) => [a, b].map(({ text, time, date, days, zone }) => JSON.stringify([text, time, date, days && [...days].sort(), zone])).every((print, _, all) => print === all[0]);
const CHANGED = "This reminder has changed since, so Undo left it alone. See Settings › Reminders.", DELETED = "This reminder was deleted since, so Undo left it alone.";
export async function undoSetReminder({ id, was, left }: SetToken, h: AccountHandle = accountHandle()): Promise<UndoOutcome> {
  const now = left && (await list(h)).find((r) => r.id === id);
  if (now && was && same(now, was)) return { already: true };
  if (now && !same(now, left)) throw new Error(CHANGED);
  // One for a single day is gone after it came, so that says nothing about the person.
  if (left && !now && was && !left.date) throw new Error(DELETED);
  if (was) await setAgain(h, was); else await remindersRequest(h, `?id=${id}`, "DELETE");
}

export async function applyDeleteReminder({ reminders }: DeleteAction, ctx: Pick<ApplyContext, "account">): Promise<ApplyResult> {
  const h = ctx.account ?? accountHandle(), gone: ReminderCopy[] = [];
  let reason = REMINDER_GONE;
  for (const { id } of reminders) {
    try {
      const { removed } = await remindersRequest<RemindersAnswer & { removed: Reminder | null }>(h, `?id=${id}`, "DELETE");
      if (removed) gone[gone.length] = reminderCopy(removed);
    } catch (error) { reason = reasonOf(error); break; }
  }
  if (!gone.length) return { status: "failed", reason };
  return { status: "applied", token: { kind: "delete_reminder", reminders: gone }, ...(gone.length < reminders.length && { notices: [`Deleted ${gone.length} of ${reminders.length}. See the others in Settings › Reminders.`] }) };
}
export async function undoDeleteReminder({ reminders }: DeleteToken, h: AccountHandle = accountHandle()): Promise<UndoOutcome> {
  let failed: unknown = null, over: unknown = null, back = 0;
  // One that is back stays as it is: they can have changed it since.
  const there = new Set((await list(h)).map((r) => r.id)), gone = reminders.filter((r) => !there.has(r.id));
  if (!gone.length) return { already: true };
  for (const reminder of gone) try { await setAgain(h, reminder); back += 1; } catch (error) {
    rethrowAccountChanged(error);
    if (error instanceof Error && error.message === PAST) over = error; else failed ??= error;
  }
  // One that is over cannot come back, and that is no reason to say so when others did. With any other error a second Undo sets them all, each one once.
  if (failed ?? (back ? null : over)) throw failed ?? over;
}
