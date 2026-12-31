// What the phone and the server both need of an action, besides its card (cards.ts) and the words (copy.ts). It loads nothing, so that the phone does not get the forms and the checks of the server.
import type { ReminderCopy, When } from "@/lib/coach/actions/set-reminder";

export type ListKind = "add_to_avoid" | "remove_from_avoid" | "add_to_eats" | "remove_from_eats";
export const LIST_MARK_KINDS: readonly ListKind[] = ["add_to_avoid", "remove_from_avoid", "add_to_eats", "remove_from_eats"];

/** A series waits for a tap, and it stays one when a newer change leaves one day of it. `series`: a day of an answer that plans more days. */
export const isSeries = (a: { date?: string; from?: string; through?: string; dates?: string[]; series?: true }): boolean =>
  a.series === true || new Set(a.dates).size > 1 || (a.through ?? a.from) !== a.from;

/** Why a meal is not marked. The server says it when it can tell, and else the phone does. */
export const NOT_MARKED = {
  recipe: (name: string) => `${name} is a recipe that you planned. Mark it on Today, where you say how much of it you ate.`,
  rules: (name: string) => `${name} has a mark from your food rules. Look at it on Today, and mark it there if you ate it.`,
  logged: (name: string, foods: string[]) => `Your log has ${foods.join(" and ")} for ${name} already. If you ate the planned meal too, mark it on Today.`,
};

export const NOTE_MAX = 2000;

export const REMINDER_GONE = "I could not find that reminder. Which one do you mean?";
export const reminderCopy = ({ id, text, time, date, days, zone }: ReminderCopy): ReminderCopy => ({ id, text, time, date, days, zone });
/** As the reminders count them: 1 is Monday and 7 is Sunday. */
export const isoDays = (days: readonly number[] | undefined): number[] | null => (days?.length ? days.map((day) => day || 7) : null);
/** The clock that it goes by. One whose time and days stay keeps the clock that it was set on, also when they are somewhere else now. */
export const zoneOf = ({ time, date, weekdays }: When, was: Omit<ReminderCopy, "id" | "text"> | undefined, here: string): string =>
  (was && was.time === time && was.date === (date ?? null) && String(was.days) === String(isoDays(weekdays)?.sort() ?? null) ? was.zone : here);
