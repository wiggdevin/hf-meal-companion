// set_reminder: their phone reminds them at the time that they named. With the id of one that is there, that one changes. Only what they said (lib/coach/reminder-*.ts) and the gate of the turn let one through.
import { z } from "zod";
import { CLOCK_TIME, clockTime, groundedBaseSchema, LOCAL_DATE, localDate, type GroundedBase } from "@/lib/coach/actions/fields";
import { dayLabel } from "@/lib/coach/actions/copy";
import { act, clarify, passThrough } from "@/lib/coach/actions/ground-kit";
import type { ActionSpec } from "@/lib/coach/actions/spec";
import { clock12 } from "@/lib/recipes-hub/put-in-meal";
import { daysSaid, REMINDER_MAX, type Reminder } from "@/lib/reminders/types";

const text = () => z.string().min(1).max(REMINDER_MAX), weekdays = () => z.array(z.number().int().min(0).max(6)).min(1).max(7);
const input = z.object({ kind: z.literal("set_reminder"), text: text(), time: clockTime(), date: localDate().optional(), weekdays: weekdays().optional(), entryId: z.uuid().optional() });
type When = { time: string; /** One day, or the days of every week. 0 is Sunday. */ date?: string; weekdays?: number[] };
/** One that is there, as it can be set again. */
export type ReminderCopy = Pick<Reminder, "id" | "text" | "time" | "date" | "days" | "zone">;
export const reminderCopy = ({ id, text, time, date, days, zone }: ReminderCopy): ReminderCopy => ({ id, text, time, date, days, zone });
export const reminderCopySchema = z.object({ id: z.uuid(), text: text(), time: z.string().regex(CLOCK_TIME), date: z.string().regex(LOCAL_DATE).nullable(), days: z.array(z.number().int().min(1).max(7)).min(1).max(7).nullable(), zone: z.string().max(64) });
export const REMINDER_GONE = "I could not find that reminder. Which one do you mean?";
type Types = {
  kind: "set_reminder"; input: z.infer<typeof input>;
  action: GroundedBase & { kind: "set_reminder"; text: string; /** The one that changes, as it was. */ was?: ReminderCopy } & When;
  token: { kind: "set_reminder"; id: string; was?: ReminderCopy };
};
/** As the reminders count them: 1 is Monday and 7 is Sunday. */
export const isoDays = (days: readonly number[] | undefined): number[] | null => (days?.length ? days.map((day) => day || 7) : null);
/** The clock that it goes by. One whose time and days stay keeps the clock that it was set on, also when they are somewhere else now. */
export const zoneOf = ({ time, date, weekdays }: When, was: Omit<ReminderCopy, "id" | "text"> | undefined, here: string): string =>
  (was && was.time === time && was.date === (date ?? null) && String(was.days) === String(isoDays(weekdays)?.sort() ?? null) ? was.zone : here);
/** "8:00" and "5 pm" as "08:00" and "17:00". Anything else stays as it is, and is then no time. */
function clock24(said: string): string {
  const [, hour, minute = "00", half] = /^(\d{1,2})(?::(\d{2}))?\s*([ap]m)?$/i.exec(said.trim()) ?? [];
  if (hour === undefined || (!half && !said.includes(":"))) return said;
  return `${String(half ? (Number(hour) % 12) + (half.toLowerCase() === "pm" ? 12 : 0) : Number(hour)).padStart(2, "0")}:${minute}`;
}
const whenSaid = ({ time, date, weekdays: days }: When) => `${date ? dayLabel(date) : daysSaid(isoDays(days) ?? [])} at ${clock12(time)}`;

export const setReminder: ActionSpec<Types> = {
  kind: "set_reminder", input,
  wire: {
    named: ["date", "weekdays", "entryId"], strings: ["text", "time"], fields: { text: z.string(), time: z.string() },
    candidate: ({ date, ...rest }, cleaned) => ({
      ...rest, ...(!Array.isArray(cleaned.weekdays) && { date }),
      ...(typeof rest.text === "string" && { text: rest.text.replace(/\s+/g, " ").trim() }),
      ...(typeof rest.time === "string" && { time: clock24(rest.time) }),
    }),
  },
  replay: z.object({ ...groundedBaseSchema, kind: z.literal("set_reminder"), text: text(), time: z.string().regex(CLOCK_TIME), date: z.string().regex(LOCAL_DATE).optional(), weekdays: weekdays().optional(), was: reminderCopySchema.optional() }),
  ground: async ({ entryId, ...value }, { ports }) => {
    if (entryId === undefined) return passThrough(value);
    const was = ports.knownReminders?.get(entryId);
    return was ? act((actionId) => ({ ...value, was: reminderCopy(was), actionId, flagged: [] })) : clarify(REMINDER_GONE);
  },
  history: (a) => `${a.was ? ` ${a.was.id}` : ""} "${a.text}" ${a.date ?? `weekdays ${a.weekdays?.join(",")}`} ${a.time}`,
  prompt: { rank: 126, lines: [
    "  set_reminder { date or weekdays, stringArgs: [text, time] } — their phone reminds them then.",
    "    Only when they ask you to remind them, never as your own idea. text is what they want to",
    "    remember, short and in their own words, with no amount, food or reason that they did not",
    "    say. time is HH:MM on their clock: work out \"in 20 minutes\" from the time now. date is one",
    "    day. One that comes again has weekdays (0 is Sunday) and no date; every day is",
    "    [0,1,2,3,4,5,6]. For every other day, every 2 hours or once a month, say that it can come",
    "    once or on days of the week. When they named no time, ask for it. To change one that is in",
    "    THEIR REMINDERS, add its id as entryId and send all of it, as it is after the change, with",
    "    its weekdays. One day of one that comes again cannot change or be left out: say so.",
  ] },
  example: { rank: 126, lines: (ctx) => [
    '  User: "remind me to take the chicken out at 5"',
    `  Final: { "kind": "final", "text": "I'll remind you today at 5:00 pm.", "actions": [{ "kind": "set_reminder", "date": "${ctx.today}", "stringArgs": ["Take the chicken out", "17:00"] }] }`,
    '  User: "remind me to stretch every weekday at 8 am"',
    '  Final: { "kind": "final", "text": "I\'ll remind you every weekday at 8:00 am.", "actions": [{ "kind": "set_reminder", "weekdays": [1, 2, 3, 4, 5], "stringArgs": ["Stretch", "08:00"] }] }',
    '  User: "make that 9" (its id is in THEIR REMINDERS)',
    '  Final: { "kind": "final", "text": "I\'ll remind you every weekday at 9:00 am.", "actions": [{ "kind": "set_reminder", "entryId": "<its id>", "weekdays": [1, 2, 3, 4, 5], "stringArgs": ["Stretch", "09:00"] }] }',
  ] },
  card: { title: (a) => `Reminder: ${whenSaid(a)}`, lines: (a) => [{ name: a.text, grams: null }] },
};
