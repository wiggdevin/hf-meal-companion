"use client";
import { ChevronRight } from "lucide-react";
import Link from "next/link";
import Card from "./Card";
import SettingsSection from "./Section";
import { CAPTION, ROW_TITLE } from "./settings-styles";
import { useReminders } from "./use-reminders";

/** The way to the reminders. It draws nothing until the server says that it can send them. */
export default function RemindersRow() {
  const { answer } = useReminders();
  if (!answer?.key) return null;
  const waiting = answer.reminders.filter((one) => one.nextAt !== null).length;
  return <SettingsSection title="Reminders"><Card>
    <Link href="/settings/reminders" className="tap flex min-h-12 items-center gap-3 no-underline">
      <span className="flex min-w-0 flex-1 flex-col"><span className={ROW_TITLE}>Reminders you asked for</span>
        <span className={CAPTION}>{waiting ? `${waiting} waiting` : "None waiting"}</span></span>
      <ChevronRight size={18} className="shrink-0 text-muted" aria-hidden="true" /></Link>
  </Card></SettingsSection>;
}
