/** RFC 5545 .ics generator with floating local meal-slot reminders. */
import type { Settings, SlotId } from "./types";
import { resolveSlotTimes } from "./plan";
import { APP_CALENDAR_NAME, APP_NAME } from "@/lib/brand";
const SCHEDULE_ANCHOR = "2026-01-01";
const BYDAY = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"] as const;
const WEEKDAY_NUM: Record<string, number> = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };
const EVENT_DURATION_MINUTES = 15;
const ALARM_LEAD_MINUTES = 15;
export const ICS_FILENAME = "meal-companion.ics";
export type IcsGenerationOptions = {
  shiftMinutes?: number; slotTimes?: Partial<Record<SlotId, string>>;
  now?: Date; mealsPerDay?: number | null; activeTargetProfile?: Settings["activeTargetProfile"];
};
const pad2 = (n: number) => String(n).padStart(2, "0");
const parseTime = (time: string) => { const [h, m] = time.split(":").map(Number); return h * 60 + m; };
const dateStamp = (d: Date) => `${d.getUTCFullYear()}${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}`;
function anchorDateFor(byday: readonly string[]): Date {
  const anchor = new Date(`${SCHEDULE_ANCHOR}T00:00:00Z`);
  return byday.map((day) => {
    const d = new Date(anchor);
    d.setUTCDate(d.getUTCDate() + ((WEEKDAY_NUM[day] - d.getUTCDay() + 7) % 7));
    return d;
  }).reduce((earliest, d) => (d < earliest ? d : earliest));
}
function floatingDateTime(d: Date, minutes: number): string {
  const day = new Date(d);
  day.setUTCDate(day.getUTCDate() + Math.floor(minutes / 1440));
  const m = ((minutes % 1440) + 1440) % 1440;
  return `${dateStamp(day)}T${pad2(Math.floor(m / 60))}${pad2(m % 60)}00`;
}
export const utcDateTime = (d: Date) =>
  `${dateStamp(d)}T${pad2(d.getUTCHours())}${pad2(d.getUTCMinutes())}${pad2(d.getUTCSeconds())}Z`;
export const escapeText = (value: string) =>
  value.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
/** No Node Buffer here: for one use, the browser build ships a 23 KB copy of it. */
const utf8 = new TextEncoder(), text = new TextDecoder("utf-8", { ignoreBOM: true });
/** Fold at 75 UTF-8 octets per RFC 5545 §3.1 without splitting multi-byte chars. */
export function foldLine(line: string): string {
  const bytes = utf8.encode(line);
  if (bytes.length <= 75) return line;
  const chunks: string[] = [];
  for (let start = 0, limit = 75; start < bytes.length; limit = 74) {
    let end = Math.min(start + limit, bytes.length);
    while (end < bytes.length && (bytes[end] & 0xc0) === 0x80) end--;
    chunks.push(text.decode(bytes.subarray(start, end)));
    start = end;
  }
  return chunks.join("\r\n ");
}
export const head = (kind: string) => ["BEGIN:VCALENDAR", "VERSION:2.0", `PRODID:-//${APP_NAME}//${kind}//EN`, "CALSCALE:GREGORIAN", "METHOD:PUBLISH"];
export const file = (lines: string[]) => [...lines, "END:VCALENDAR"].map(foldLine).join("\r\n") + "\r\n";
/** When a meal is. It names no time zone, so it stays at its hour for somebody who travels, and when the clocks change. */
export const mealWhen = (day: Date, time: string): string[] => [`DTSTART:${floatingDateTime(day, parseTime(time))}`,
  `DTEND:${floatingDateTime(day, parseTime(time) + EVENT_DURATION_MINUTES)}`];
export const mealAlarm = (summary: string): string[] => ["BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${summary}`, `TRIGGER:-PT${ALARM_LEAD_MINUTES}M`, "END:VALARM"];
export function generateMealPlanIcs(options: IcsGenerationOptions = {}): string {
  const dtstamp = utcDateTime(options.now ?? new Date());
  const anchor = anchorDateFor(BYDAY);
  const lines: string[] = [...head("meal-plan"), `X-WR-CALNAME:${APP_CALENDAR_NAME}`];
  const slots = resolveSlotTimes("rest", {
    slotTimes: options.slotTimes ?? {}, shiftMinutes: options.shiftMinutes ?? 0,
    mealsPerDay: options.mealsPerDay, activeTargetProfile: options.activeTargetProfile,
  });
  slots.forEach(({ slot, time }, index) => {
    const summary = escapeText(`Meal ${index + 1}`);
    lines.push(
      "BEGIN:VEVENT", `UID:${slot}@meal-companion.local`, `DTSTAMP:${dtstamp}`,
      ...mealWhen(anchor, time),
      `RRULE:FREQ=WEEKLY;BYDAY=${BYDAY.join(",")}`,
      `SUMMARY:${summary}`, `DESCRIPTION:${escapeText("A meal from your personal plan.")}`,
      ...mealAlarm(summary), "END:VEVENT",
    );
  });
  return file(lines);
}
/** Events that happen once, at a moment in time. The same `uid` again (one card, tapped twice) is the same event. A changed card has other ones, so its events come beside the old. */
export type CalendarMoment = { uid: string; title: string; note?: string; start: Date; end: Date };
export const eventsIcs = (events: readonly CalendarMoment[], now = new Date()): string => file([...head("events"), ...events.flatMap((e) => [
  "BEGIN:VEVENT", `UID:${e.uid}@meal-companion.local`, `DTSTAMP:${utcDateTime(now)}`, `DTSTART:${utcDateTime(e.start)}`, `DTEND:${utcDateTime(e.end)}`,
  `SUMMARY:${escapeText(e.title)}`, ...(e.note ? [`DESCRIPTION:${escapeText(e.note)}`] : []), "END:VEVENT",
])]);
/** The page of Google Calendar with the event filled in. Nothing is saved until the person taps Save there. */
export const googleEventUrl = (e: CalendarMoment, tz: string): string => `https://calendar.google.com/calendar/render?${new URLSearchParams({
  action: "TEMPLATE", text: e.title, dates: `${utcDateTime(e.start)}/${utcDateTime(e.end)}`, ctz: tz, ...(e.note ? { details: e.note } : {}),
})}`;
export function icsDataUri(ics: string): string {
  const base64 = btoa(Array.from(utf8.encode(ics), (byte) => String.fromCharCode(byte)).join(""));
  return `data:text/calendar;charset=utf-8;base64,${base64}`;
}
export function icsBlob(ics: string): Blob {
  if (typeof Blob === "undefined") throw new Error("icsBlob() requires a browser environment (Blob is undefined).");
  return new Blob([ics], { type: "text/calendar;charset=utf-8" });
}
