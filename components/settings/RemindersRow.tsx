"use client";
import ActionRow from "./ActionRow";
import { useReminders } from "./use-reminders";

/** The way to the reminders, the last line of the menu: it draws nothing until the server says that it can send them, and no other line moves when it comes. */
export default function RemindersRow() {
  const { answer } = useReminders();
  if (!answer?.key) return null;
  const waiting = answer.reminders.filter((one) => one.nextAt !== null).length;
  return <div className="border-t border-hairline py-1"><ActionRow href="/settings/reminders"
    label={<span className="text-body-md font-semibold">Reminders</span>} detail={waiting ? `${waiting} waiting` : "The ones you ask your coach for"} /></div>;
}
