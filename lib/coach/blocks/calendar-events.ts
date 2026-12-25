/** Events that the coach wrote for the person's own calendar. The app cannot write in one: only their tap on the card puts them there. */
import { z } from "zod";
import { clean } from "@/lib/coach/blocks/clean";
import { instantAt } from "@/lib/zoned-time";

export const MAX_EVENTS = 7, MAX_MINUTES = 720;
const eventSchema = z.object({
  title: z.string().min(1).max(80), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "must be YYYY-MM-DD"),
  start: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, "must be HH:MM in 24 hours"),
  minutes: z.number().int().min(5).max(MAX_MINUTES), note: z.string().max(300).optional(),
});
export const calendarCardArgsSchema = z.object({ events: z.array(eventSchema).min(1).max(MAX_EVENTS) });
export const calendarEventsBlockV1Schema = z.object({
  kind: z.literal("calendar_events"), v: z.literal(1), id: z.string().min(1), tz: z.string().min(1).max(64),
  events: z.array(eventSchema.strict()).min(1).max(MAX_EVENTS),
}).strict();
export type CalendarEvent = z.infer<typeof eventSchema>;
export type CalendarEventsBlockV1 = z.infer<typeof calendarEventsBlockV1Schema>;

const YEAR_MS = 366 * 86_400_000;
/** The times are in the person's own clock. A time that does not exist or is over is said to the model, and there is no card. */
export function hydrateCalendarEvents(id: string, args: z.infer<typeof calendarCardArgsSchema>, tz: string, now: Date): CalendarEventsBlockV1 | { problem: string } {
  const events: { at: number; event: CalendarEvent }[] = [];
  for (const { title: said, note: more, ...when } of args.events) {
    const title = clean(said, 80), note = clean(more, 300), at = instantAt(when.date, when.start, tz)?.getTime();
    if (!title) return { problem: "Each event needs a short title in plain words, with no link." };
    if (at === undefined) return { problem: `There is no ${when.date} ${when.start} in their calendar.` };
    if (at < now.getTime()) return { problem: `${when.date} ${when.start} is over. Choose a later time, or ask which day they mean.` };
    if (at > now.getTime() + YEAR_MS) return { problem: `${when.date} is more than a year away.` };
    events.push({ at, event: { title, ...when, ...(note ? { note } : {}) } });
  }
  return { kind: "calendar_events", v: 1, id, tz, events: events.sort((a, b) => a.at - b.at).map(({ event }) => event) };
}
/** Every word that the model wrote on the card, for the check against the food rules. */
export const eventWords = (block: CalendarEventsBlockV1): string => block.events.flatMap((e) => [e.title, ...(e.note ? [e.note] : [])]).join("\n");

export const CALENDAR_LINE = "[events on a card,";
/** What the model reads later, so that it can change its own events. Whether they put them in their calendar is not known here. */
export function calendarEventsLine(blocks: unknown): string | null {
  for (const raw of Array.isArray(blocks) ? blocks : []) {
    const { data } = calendarEventsBlockV1Schema.safeParse(raw);
    if (data) return `${CALENDAR_LINE} for them to add: ${data.events.map((e) => `${e.title}, ${e.date} ${e.start}, ${e.minutes} min`).join("; ")}]`;
  }
  return null;
}
