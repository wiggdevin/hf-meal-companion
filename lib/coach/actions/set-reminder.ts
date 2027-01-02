// set_reminder: their phone reminds them at the time that they named. With the id of one that is there, that one changes. Only what they said (lib/coach/reminder-*.ts) and the gate of the turn let one through.
import { z } from "zod";
import { CARDS } from "@/lib/coach/actions/cards";
import { CLOCK_TIME, clockTime, groundedBaseSchema, LOCAL_DATE, localDate, type GroundedBase } from "@/lib/coach/actions/fields";
import { act, clarify, passThrough } from "@/lib/coach/actions/ground-kit";
import { REMINDER_GONE, reminderCopy } from "@/lib/coach/actions/shared";
import type { ActionSpec } from "@/lib/coach/actions/spec";
import { REMINDER_MAX, type Reminder } from "@/lib/reminders/types";

const text = () => z.string().min(1).max(REMINDER_MAX), weekdays = () => z.array(z.number().int().min(0).max(6)).min(1).max(7);
const input = z.object({ kind: z.literal("set_reminder"), text: text(), time: clockTime(), date: localDate().optional(), weekdays: weekdays().optional(), entryId: z.uuid().optional() });
export type When = { time: string; /** One day, or the days of every week. 0 is Sunday. */ date?: string; weekdays?: number[] };
/** One that is there, as it can be set again. */
export type ReminderCopy = Pick<Reminder, "id" | "text" | "time" | "date" | "days" | "zone">;
export const reminderCopySchema = z.object({ id: z.uuid(), text: text(), time: z.string().regex(CLOCK_TIME), date: z.string().regex(LOCAL_DATE).nullable(), days: z.array(z.number().int().min(1).max(7)).min(1).max(7).nullable(), zone: z.string().max(64) });
type Types = {
  kind: "set_reminder"; input: z.infer<typeof input>;
  action: GroundedBase & { kind: "set_reminder"; text: string; /** The one that changes, as it was. */ was?: ReminderCopy } & When;
  token: { kind: "set_reminder"; id: string; was?: ReminderCopy; /** As the server kept it, so that Undo sees a later change. */ left?: ReminderCopy };
};
/** "8:00" and "5 pm" as "08:00" and "17:00". Anything else stays as it is, and is then no time. */
function clock24(said: string): string {
  const [, hour, minute = "00", half] = /^(\d{1,2})(?::(\d{2}))?\s*([ap]m)?$/i.exec(said.trim()) ?? [];
  if (hour === undefined || (!half && !said.includes(":"))) return said;
  return `${String(half ? (Number(hour) % 12) + (half.toLowerCase() === "pm" ? 12 : 0) : Number(hour)).padStart(2, "0")}:${minute}`;
}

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
  card: CARDS.set_reminder,
};
