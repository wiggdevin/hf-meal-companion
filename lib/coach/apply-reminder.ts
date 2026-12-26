"use client";
/** A reminder from a chat is set through the same address as in Settings. Its id is the id of the action, so a card that runs twice sets one. */
import type { CoachAction } from "@/lib/coach/actions";
import { isoDays } from "@/lib/coach/actions/set-reminder";
import type { ApplyContext, ApplyResult, UndoToken } from "@/lib/coach/apply-shared";
import { accountHandle, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import { remindersRequest } from "@/lib/reminders/request";
import { REMINDERS_MAX, type RemindersAnswer, type ReminderSetStatus } from "@/lib/reminders/types";

type SetAction = Extract<CoachAction, { kind: "set_reminder" }>;
type SetToken = Extract<UndoToken, { kind: "set_reminder" }>;
const NOT_SET: Record<Exclude<ReminderSetStatus, "set">, string> = {
  past: "That time is over. Ask for a later one.", full: `${REMINDERS_MAX} reminders are waiting already. Delete one in Settings › Reminders, then try again.`,
};
export const ON_NO_PHONE = "Reminders are off on this phone. Turn them on in Settings › Reminders, or it will not come.";
export const ON_ANOTHER_PHONE = "It comes to your other phone or browser. Reminders are off on this one.";

/** It is set. Whether this phone shows it is a second question, and no answer to that changes the first. */
async function onThisPhone(h: AccountHandle, key: string): Promise<{ shows: boolean; others: number } | null> {
  try {
    const { lookHere, phoneCannot } = await import("@/lib/reminders/phone"), { here, others } = await lookHere(h, key);
    return { shows: here && !phoneCannot(), others };
  } catch (error) { rethrowAccountChanged(error); return null; }
}
export async function applySetReminder(action: SetAction, ctx: Pick<ApplyContext, "tz" | "account">): Promise<ApplyResult> {
  const h = ctx.account ?? accountHandle();
  try {
    const { status, key } = await remindersRequest<RemindersAnswer & { status: ReminderSetStatus }>(h, "", "POST",
      { id: action.actionId, text: action.text, time: action.time, date: action.date ?? null, days: isoDays(action.weekdays), zone: ctx.tz });
    if (status !== "set") return { status: "failed", reason: NOT_SET[status] };
    const phone = key ? await onThisPhone(h, key) : null;
    return { status: "applied", token: { kind: "set_reminder", id: action.actionId }, ...(phone && !phone.shows && { notices: [phone.others ? ON_ANOTHER_PHONE : ON_NO_PHONE] }) };
  } catch (error) {
    rethrowAccountChanged(error);
    return { status: "failed", reason: error instanceof Error && !(error instanceof TypeError) ? error.message : "That did not save. Try again." };
  }
}
export async function undoSetReminder(token: SetToken, h: AccountHandle = accountHandle()): Promise<void> {
  await remindersRequest(h, `?id=${token.id}`, "DELETE");
}
