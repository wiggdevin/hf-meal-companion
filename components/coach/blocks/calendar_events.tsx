"use client";
/** Events for the person's own calendar. A tap opens Google Calendar with the event filled in, or hands the phone a calendar file. */
import Button, { buttonClasses } from "@/components/ui/Button";
import { useButtonStatus } from "@/components/ui/useButtonStatus";
import { APP_CALENDAR_NAME } from "@/lib/brand";
import type { CalendarEventsBlockV1 } from "@/lib/coach/blocks/calendar-events";
import { eventsIcs, googleEventUrl, type CalendarMoment } from "@/lib/ics";
import { isCancel, shareOrDownloadCalendar } from "@/lib/ics-share";
import { instantAt } from "@/lib/zoned-time";

const CAPTION = "m-0 text-caption text-muted";
export default function CalendarEventsBlock({ block }: { block: CalendarEventsBlockV1 }) {
  const file = useButtonStatus(), { tz } = block;
  const show = (at: Date, form: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: tz, ...form }).format(at);
  const events: CalendarMoment[] = block.events.flatMap((e, i) => {
    const start = instantAt(e.date, e.start, tz);
    return start ? [{ uid: `${block.id}-${i}`, title: e.title, note: e.note, start, end: new Date(start.getTime() + e.minutes * 60_000) }] : [];
  });
  if (!events.length) return null;
  return <section aria-label="For your calendar" className="shell"><div className="surface card-sm card-ivory flex flex-col gap-3">
    <ul className="m-0 flex list-none flex-col gap-3 p-0">
      {events.map((e) => <li key={e.uid} className="flex flex-col gap-2 border-b border-hairline pb-3">
        <div className="flex flex-col gap-0.5">
          <p className="m-0 text-body font-semibold text-charcoal">{e.title}</p>
          <p className={CAPTION}>{show(e.start, { weekday: "short", month: "short", day: "numeric" })}, {show(e.start, { hour: "numeric", minute: "2-digit" })} to {show(e.end, { hour: "numeric", minute: "2-digit" })}</p>
          {e.note && <p className={`break-words ${CAPTION}`}>{e.note}</p>}
        </div>
        <a href={googleEventUrl(e, tz)} target="_blank" rel="noreferrer" aria-label={`Add ${e.title} to Google Calendar`}
          className={buttonClasses({ variant: "secondary", size: "sm", className: "self-start no-underline" })}>Add to Google Calendar</a>
      </li>)}
    </ul>
    <Button variant="ghost" size="sm" className="-ml-3 self-start" status={file.status} confirmLabel="Opened" errorLabel="Try again"
      onClick={() => void file.run(() => shareOrDownloadCalendar(eventsIcs(events), "events.ics", APP_CALENDAR_NAME)).then((res) => { if (!res.ok && isCancel(res.error)) file.reset(); })}>
      {events.length > 1 ? "Add all to Apple or another calendar" : "Add to Apple or another calendar"}</Button>
  </div></section>;
}
