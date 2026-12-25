/** Events that the coach wrote for the person's own calendar. The app cannot write in one: only their tap on the card puts them there. */
import { z } from "zod";
import { clean } from "@/lib/coach/blocks/clean";
import { instantAt } from "@/lib/zoned-time";

export const MAX_EVENTS = 7, MAX_MINUTES = 720;
const eventSchema = z.object({
  title: z.string().min(1).max(80), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "must be YYYY-MM-DD"),
  start: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, "must be HH:MM in 24 hours"),
  minutes: z.number().int().min(5).max(MAX_MINUTES), note: z.string().max(300).optional(),
  /** Every food and dish that the title and the note name. The card does not show them: they are what is checked against the food rules. */
  foods: z.array(z.string().min(1).max(80)).max(11),
});
/** `about` makes the model say if there is something to eat in it: "Pad thai" has no other sign of that. */
export const calendarCardArgsSchema = z.object({ events: z.array(eventSchema.extend({ about: z.enum(["food", "training", "other"]) })).min(1).max(MAX_EVENTS) });
export const calendarEventsBlockV1Schema = z.object({
  kind: z.literal("calendar_events"), v: z.literal(1), id: z.string().min(1), tz: z.string().min(1).max(64),
  events: z.array(eventSchema.extend({ foods: eventSchema.shape.foods.optional() }).strict()).min(1).max(MAX_EVENTS),
}).strict();
export type CalendarEventsBlockV1 = z.infer<typeof calendarEventsBlockV1Schema>;
export type CalendarEvent = CalendarEventsBlockV1["events"][number];

const YEAR_MS = 366 * 86_400_000;
/** "bit.ly/abc", "//evil.example" and "ftp://…" go into the link and the file too, so there is none. "7 a.m." and "3.5 km" are no links. */
const LINK = /\w+:\/\/|(?:^|[\s'"(])\/\/\w|<\/?[a-z]|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?:\/|\b(?!\.))/i;
const plain = (value: string | undefined, max: number) => { const said = clean(value, max); return said && !LINK.test(said) ? said : null; };
/** "Dinner" names no dish, "Dinner: pad thai" does. */
const MEAL = /\b(?:breakfast|brunch|lunch|dinner|supper|snack|meal|cook\w*|bake|baking|eat|eating|recipe|smoothie|shake)s?\b/gi;
const NO_DISH = /\b(?:the|an?|my|our|your|and|or|for|with|at|in|on|to|of|time|prep\w*|make|have|early|late|quick|light|big|small|healthy|family|friends?|home|out|break|batch|week\w*|\w+day|tonight|tomorrow|pre|post|before|after|workout|training|run|gym|remember|\d+)\b/gi;
const namesDish = (words: string, food: boolean) => (food || new RegExp(MEAL.source, "i").test(words)) && /\p{L}{3}/u.test(words.replace(MEAL, " ").replace(NO_DISH, " "));
/** On the night that the clock goes forward there is no 02:30. */
const shows = (at: Date, start: string, tz: string) => new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at) === start;
/** The times are in the person's own clock. A time that does not exist or is over is said to the model, and there is no card. */
export function hydrateCalendarEvents(id: string, args: z.infer<typeof calendarCardArgsSchema>, tz: string, now: Date): CalendarEventsBlockV1 | { problem: string } {
  const events: { at: number; event: CalendarEvent }[] = [];
  for (const { title: said, note: more, foods, about, ...when } of args.events) {
    const title = plain(said, 80), note = plain(more, 300), start = instantAt(when.date, when.start, tz), at = start?.getTime();
    if (!title) return { problem: "Each event needs a short title in plain words, with no link." };
    if (at === undefined || !shows(start!, when.start, tz)) return { problem: `There is no ${when.date} ${when.start} in their calendar.` };
    if (at < now.getTime()) return { problem: `${when.date} ${when.start} is over. Choose a later time, or ask which day they mean.` };
    if (at > now.getTime() + YEAR_MS) return { problem: `${when.date} is more than a year away.` };
    if (!foods.length && namesDish(`${title} ${note ?? ""}`, about === "food")) return { problem: `List every food and dish of "${title}" in foods, so that it can be checked against their food rules.` };
    events.push({ at, event: { title, ...when, ...(note ? { note } : {}), ...(foods.length ? { foods } : {}) } });
  }
  return { kind: "calendar_events", v: 1, id, tz, events: events.sort((a, b) => a.at - b.at).map(({ event }) => event) };
}
/** Every word that the model wrote for the card, for the check against the food rules. */
export const eventWords = (block: CalendarEventsBlockV1): string => block.events.flatMap((e) => [e.title, ...(e.note ? [e.note] : []), ...(e.foods ?? [])]).join("\n");
export const eventFoods = (block: CalendarEventsBlockV1) => [...new Set(block.events.flatMap((e) => e.foods ?? []))].map((name) => ({ name }));
/** Two calls in one step are two parts of one card. A call in a later step is a correction, and takes its place. */
export const joinEvents = (a: CalendarEventsBlockV1, b: CalendarEventsBlockV1): CalendarEventsBlockV1 =>
  ({ ...b, events: [...a.events, ...b.events].sort((x, y) => `${x.date} ${x.start}`.localeCompare(`${y.date} ${y.start}`)).slice(0, MAX_EVENTS) });

export const CALENDAR_LINE = "[events on a card,";
/** What the model reads later, so that it can change its own events. Whether they put them in their calendar is not known here. */
export function calendarEventsLine(blocks: unknown): string | null {
  for (const raw of Array.isArray(blocks) ? blocks : []) {
    const { data } = calendarEventsBlockV1Schema.safeParse(raw);
    if (data) return `${CALENDAR_LINE} for them to add: ${data.events.map((e) => `${e.title}, ${e.date} ${e.start}, ${e.minutes} min`).join("; ")}]`;
  }
  return null;
}
