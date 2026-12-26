/** A reminder that the person asked for (docs/specs/reminders.md), and how its time is said. Runs on the server and on the phone. */
import { clock12 } from "@/lib/recipes-hub/put-in-meal";

export const REMINDER_MAX = 140, REMINDERS_MAX = 20;
/** `time` is the clock in `zone`. Either `date` (once) or `days` (every week; 1 is Monday) is set. */
export type ReminderTime = { time: string; date: string | null; days: number[] | null; zone: string };
/** sent: a phone took it. no_phone: none was there to send to. failed: none took it. missed: it was too late to send. */
export type ReminderResult = "sent" | "no_phone" | "failed" | "missed";
export type Reminder = ReminderTime & { id: string; text: string; nextAt: string | null; lastAt: string | null; lastResult: ReminderResult | null };
export type ReminderSetStatus = "set" | "past" | "full";
/** `key`: the public half of the key of this server, or null while it cannot send. */
export type RemindersAnswer = { key: string | null; reminders: Reminder[] };
/** `here`: this browser gets the reminders of the account. `words`: it shows them on its lock screen. `others`: how many more get them.
 *  `ended`: it was one of them until the service of the browser ended its address, and nobody turned it off. */
export type PhoneAnswer = { here: boolean; words: boolean; others: number; ended?: true };

const dayName = (day: number, weekday: "long" | "short") => new Date(Date.UTC(2024, 0, day)).toLocaleDateString("en-US", { weekday, timeZone: "UTC" }); // 2024-01-01 is a Monday.
export const daysSaid = (days: readonly number[]): string => {
  const key = [...days].sort().join("");
  if (key === "1234567") return "Every day";
  if (key === "12345") return "Every weekday";
  return `Every ${new Intl.ListFormat("en-US").format([...days].sort().map((d) => dayName(d, days.length === 1 ? "long" : "short")))}`;
};
const dateSaid = (date: string, today: string): string => {
  const days = Math.round((Date.parse(date) - Date.parse(today)) / 86_400_000);
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC", ...(date.slice(0, 4) !== today.slice(0, 4) && { year: "numeric" }) });
};
/** One zone can have two names, "Asia/Calcutta" and "Asia/Kolkata". For both of them this gives the same one. */
const oneName = (zone: string): string => { try { return new Intl.DateTimeFormat("en-US", { timeZone: zone }).resolvedOptions().timeZone; } catch { return zone; } };
/** "Every weekday at 8:00 am", "Tomorrow at 5:00 pm". A zone that is not where they are now is named: "Today at 5:00 pm, Berlin time". */
export function whenOf({ time, date, days, zone }: ReminderTime, here: { today: string; zone: string }): string {
  const day = date ? dateSaid(date, here.today) : daysSaid(days ?? []);
  return `${day} at ${clock12(time)}${oneName(zone) === oneName(here.zone) ? "" : `, ${zone.split("/").at(-1)!.replaceAll("_", " ")} time`}`;
}
