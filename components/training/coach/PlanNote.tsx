"use client";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import { activeProgramProgress, readActiveProgram } from "@/lib/training/active-program";
import type { AccountHandle } from "@/lib/device/account";
import { todayIso } from "@/lib/settings/date";
import { NOTE_ITEMS, type CoachFeed, type CoachNote, type NoteItem } from "@/lib/training/coach-notes";
import { forWhom, type Take } from "@/lib/training/coach-room";
import { exerciseKey } from "@/lib/training/shared";
import ExercisePicker from "../studio/ExercisePicker";
import NoteFor from "./NoteFor";
import { focusAfter } from "../place";
import { Aside, BtnRow, MovementArt, Stack, useFocusSwap } from "../ui";

/** Who it is for, and which lifts it covers. All of it is optional: a coach can also just talk. */
export default function PlanNote({ h, take, people, notes, onEdit, onSpeak }: {
  h: AccountHandle; take: Take; people: CoachFeed["clients"]; notes: readonly CoachNote[];
  onEdit: (patch: Partial<Take>) => void; onSpeak: () => void;
}) {
  const [picking, setPicking] = useState(false);
  const picker = useRef<HTMLDivElement>(null); const add = useRef<HTMLButtonElement>(null);
  useFocusSwap(picking, picker, add);
  const { items } = take; const to = forWhom(take, people);
  const put = (names: readonly string[], cues: readonly (string | null)[] = []) => {
    const next: NoteItem[] = [];
    names.forEach((name, i) => { if (next.length < NOTE_ITEMS && !next.some((n) => exerciseKey(n.name) === exerciseKey(name))) next.push({ name, at: null, cue: cues[i] ?? null }); });
    onEdit({ items: next });
  };
  // The button goes with the change, and so does the one that adds more once the note is full.
  const start = useRef<HTMLButtonElement>(null);
  const swap = (pressed: Element, change: () => void) => { flushSync(change); focusAfter(pressed, add.current ?? start.current); };
  const last = notes.find((n) => n.mine && n.items.length > 0);
  const [mine] = useState(() => { const doc = readActiveProgram(h); return doc && activeProgramProgress(doc, todayIso()).todayDay; });
  if (people.length === 0) return <Aside>Nobody can hear a note yet. Invite someone under Voice coaching first.</Aside>;
  if (picking) return <Stack><ExercisePicker ref={picker} first={items.length === 0} onChoose={(name) => { put([...items.map((i) => i.name), name], items.map((i) => i.cue)); setPicking(false); }} />
    <Button variant="ghost" onClick={() => setPicking(false)}>Back</Button></Stack>;
  return <Stack gap={4}>
    <NoteFor linkId={take.linkId} people={people} onChange={(linkId) => onEdit({ linkId })} />
    {to === null && <Aside>The person this was for no longer gets your notes. Choose who it is for now.</Aside>}
    <Field id="note-title" label="Name of today's session" placeholder="Lower body, steady" maxLength={80} autoComplete="off"
      value={take.title} onChange={(e) => onEdit({ title: e.target.value })} />
    {items.length > 0 && <ul className="m-0 flex list-none flex-col gap-3 p-0">{items.map((item, i) => <li key={item.name} className="train-day-card">
      <div className="flex items-center gap-3"><span className="voice-art voice-art-ink"><MovementArt exercise={item.name} size="sm" decorative /></span>
        <strong className="min-w-0 flex-1 break-words text-body font-semibold text-charcoal">{item.name}</strong>
        <Button variant="ghost" size="sm" aria-label={`Remove ${item.name}`} onClick={(e) => swap(e.currentTarget, () => onEdit({ items: items.filter((x) => x !== item) }))}>Remove</Button></div>
      <Field id={`note-cue-${i}`} label="Watch for" aria-label={`Watch for on ${item.name}`} placeholder="One form cue to remember" maxLength={160} autoComplete="off" value={item.cue ?? ""}
        onChange={(e) => onEdit({ items: items.map((x) => (x === item ? { ...x, cue: e.target.value || null } : x)) })} /></li>)}</ul>}
    <BtnRow>
      {items.length < NOTE_ITEMS && <Button ref={add} variant="secondary" onClick={() => setPicking(true)}>{items.length > 0 ? "Add another lift" : "Add today's lifts"}</Button>}
      {items.length === 0 && last && <Button variant="secondary" onClick={(e) => swap(e.currentTarget, () => put(last.items.map((x) => x.name), last.items.map((x) => x.cue)))}>Same lifts as last note</Button>}
      {items.length === 0 && mine && mine.exercises.length > 0 && <Button variant="secondary" onClick={(e) => swap(e.currentTarget, () => { put(mine.exercises); if (!take.title) onEdit({ title: mine.name.slice(0, 80) }); })}>Use my own program today</Button>}</BtnRow>
    <Button ref={start} variant="primary" size="lg" block disabled={to === null} onClick={onSpeak}>Start recording</Button>
    <Aside>Up to 3 minutes. You can listen before it is sent.</Aside>
  </Stack>;
}
