"use client";

import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import type { ClubEventInput } from "@/components/social/social-client";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import Field from "@/components/ui/Field";
import Notice from "@/components/ui/Notice";
import Tag from "@/components/ui/Tag";
import { MOST_EVENTS } from "@/lib/social/events";
import type { ClubEventView } from "@/lib/social/types";

const zoneHere = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
/** The time a clock at the place shows, with its zone when that is not the zone of this phone. A phone that does not know the zone shows its own. */
function when({ startsAt, timeZone }: Pick<ClubEventView, "startsAt" | "timeZone">): string {
  const at = new Date(startsAt), here = zoneHere(), otherYear = at.getFullYear() !== new Date().getFullYear();
  const show = (zone: string) => at.toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: zone,
    ...(otherYear && { year: "numeric" }), ...(zone !== here && { timeZoneName: "short" }) });
  try { return show(timeZone); } catch { return show(here); }
}
/** A moment as the field of the form wants it: on the clock of this phone, without a zone. */
const local = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
const EMPTY = { title: "", at: "", place: "", note: "" };

/** What a club plans: who is in the club sees where and when, and says that they go. */
export default function ClubEvents({ clubId, events, busy, error, onErrorSeen, onCreate, onGo, onCancel, onReport }: {
  clubId: string; events: readonly ClubEventView[] | null; busy: boolean; error: string | null; onErrorSeen: () => void;
  onCreate: (input: ClubEventInput) => Promise<boolean>; onGo: (id: string, going: boolean) => void; onCancel: (id: string) => Promise<boolean>; onReport: (e: ClubEventView) => void;
}) {
  const [open, setOpen] = useState(false), [draft, setDraft] = useState(EMPTY), [saving, setSaving] = useState(false);
  const [asking, setAsking] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const set = (part: Partial<typeof EMPTY>) => setDraft((d) => ({ ...d, ...part }));
  // The question goes away with the event, also when that is only seen on reading the club again.
  const askedIsOff = asking !== null && !events?.some((e) => e.id === asking && !e.cancelled);
  if (askedIsOff) setAsking(null);
  // The keyboard goes to the list when it was on a button that left, and stays where the person has moved on to. It goes there in the same
  // step, so that no key press falls between the two.
  const asked = useRef(false);
  useLayoutEffect(() => {
    if (asked.current && asking === null && document.activeElement === document.body) list.current?.focus();
    asked.current = asking !== null;
  }, [asking]);
  const ready = draft.title.trim().length > 1 && draft.place.trim().length > 1 && draft.at !== "";

  async function submit(e: FormEvent) {
    e.preventDefault();
    const at = new Date(draft.at);
    if (saving || !ready || Number.isNaN(at.getTime())) return;
    setSaving(true);
    try {
      const ok = await onCreate({ clubId, title: draft.title.trim(), place: draft.place.trim(), note: draft.note.trim() || undefined, startsAt: at.toISOString(), timeZone: zoneHere() });
      if (ok) { setDraft(EMPTY); setOpen(false); list.current?.focus(); }
    } finally { setSaving(false); }
  }

  return (
    <CardFrame as="section" title="Events" aria-label="Events" id={`club-events-${clubId}`}>
      <div ref={list} tabIndex={-1} className="mt-2 flex flex-col gap-3 outline-none">
        {!events && <p className="m-0 text-caption text-graphite">The events could not be loaded right now. Open the club again later.</p>}
        {events?.length === 0 && <p className="m-0 text-caption text-graphite">Nothing is planned yet.</p>}
        {events && events.length > 0 && <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {events.map((e) => (
            <li key={e.id} className="flex flex-col gap-1">
              <div className="flex items-start justify-between gap-2">
                <h3 className="m-0 min-w-0 break-words text-caption font-medium text-charcoal">{e.title}</h3>
                {e.cancelled && <Tag tone="red">Cancelled</Tag>}
              </div>
              <p className="m-0 text-caption text-charcoal"><time dateTime={e.startsAt}>{when(e)}</time></p>
              <p className="m-0 break-words text-caption text-graphite">{e.place}</p>
              {e.note && <p className="m-0 break-words text-caption text-graphite">{e.note}</p>}
              <p className="m-0 text-tiny text-muted">Planned by {e.mine ? "you" : `@${e.hostHandle}`} · {e.goingCount} going</p>
              {e.with.length > 0 && <p className="m-0 break-words text-tiny text-muted">Going with you: {e.with.join(", ")}</p>}
              {asking === e.id && !e.cancelled ? (
                <div key="ask" className="flex flex-wrap items-center gap-2" role="group" aria-label={`Cancel ${e.title}?`}>
                  <span className="text-caption text-charcoal">Cancel it for everyone?</span>
                  <Button variant="danger" size="sm" autoFocus aria-disabled={busy || undefined}
                    onClick={() => { void onCancel(e.id); }}>Yes, cancel it</Button>
                  <Button variant="ghost" size="sm" onClick={() => setAsking(null)}>Keep it</Button>
                </div>
              ) : !(e.mine && e.cancelled) && (
                <div className="flex flex-wrap gap-2">
                  {!e.mine && !e.cancelled && <Button variant={e.going ? "secondary" : "primary"} size="sm" aria-label={`${e.going ? "I can't go" : "I'll go"}: ${e.title}`}
                    aria-disabled={busy || undefined} onClick={() => { if (!busy) onGo(e.id, !e.going); }}>{e.going ? "I can't go" : "I'll go"}</Button>}
                  {e.canCancel && <Button variant="ghost" size="sm" aria-label={`Cancel event: ${e.title}`} onClick={() => setAsking(e.id)}>Cancel event</Button>}
                  {!e.mine && <Button variant="ghost" size="sm" aria-label={`Report event: ${e.title}`} onClick={() => onReport(e)}>Report</Button>}
                </div>
              )}
            </li>
          ))}
        </ul>}
        {events && events.filter((e) => !e.cancelled).length >= MOST_EVENTS && <p className="m-0 text-tiny text-muted">Later events show up here when these are over.</p>}
        {error && <Notice tone="error" title={error} onDismiss={onErrorSeen} />}
        <p className="m-0 text-tiny text-muted">Members of this club see the time and the place. People who go see each other&apos;s names.</p>
        <Button variant="ghost" size="md" className="self-start" aria-expanded={open} aria-controls={`club-event-form-${clubId}`} onClick={() => setOpen((p) => !p)}>
          {open ? "Close" : "+ Plan an event"}
        </Button>
        {open && (
          <form id={`club-event-form-${clubId}`} className="flex flex-col gap-2" onSubmit={(e) => { void submit(e); }}>
            <Field id={`ev-title-${clubId}`} label="What" maxLength={80} value={draft.title} placeholder="Easy Saturday run" onChange={(e) => set({ title: e.target.value })} />
            <Field id={`ev-at-${clubId}`} label="When" type="datetime-local" min={local(new Date())} value={draft.at} onChange={(e) => set({ at: e.target.value })} />
            <Field id={`ev-place-${clubId}`} label="Where" maxLength={120} value={draft.place} placeholder="The north gate of the park" onChange={(e) => set({ place: e.target.value })}
              hint="Choose a public place, never a home address. Anyone in Community can join this club and read it." />
            <Field id={`ev-note-${clubId}`} label="Note (optional)" maxLength={300} value={draft.note} placeholder="5 km, slow pace" onChange={(e) => set({ note: e.target.value })} />
            <Button type="submit" variant="primary" size="md" disabled={!ready} status={saving ? "pending" : "idle"}>{saving ? "Saving…" : "Plan event"}</Button>
          </form>
        )}
      </div>
    </CardFrame>
  );
}
