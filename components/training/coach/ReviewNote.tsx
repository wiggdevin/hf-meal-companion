"use client";
import { useEffect, useRef, useState } from "react";
import Button from "@/components/ui/Button";
import type { AccountHandle } from "@/lib/device/account";
import { todayIso } from "@/lib/settings/date";
import { clockText, type CoachFeed } from "@/lib/training/coach-notes";
import { sendNote } from "@/lib/training/coach-notes-client";
import type { CoachRoom, Take } from "@/lib/training/coach-room";
import { AlertLine, Aside, Stack, useAbortSlot, useFocusSwap } from "../ui";

export default function ReviewNote({ h, take, people, room, onEdit, onAgain, onSent }: {
  h: AccountHandle; take: Take; people: CoachFeed["clients"]; room: CoachRoom;
  onEdit: (patch: Partial<Take>) => void; onAgain: () => void; onSent: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const player = useRef<HTMLAudioElement>(null); const send = useRef<HTMLButtonElement>(null);
  const yes = useRef<HTMLButtonElement>(null); const again = useRef<HTMLButtonElement>(null);
  const { begin } = useAbortSlot(h);
  const { clip } = take;
  useFocusSwap(asking, yes, again);
  useEffect(() => { send.current?.focus(); }, []);
  useEffect(() => {
    const el = player.current; if (!clip || !el) return;
    const url = URL.createObjectURL(clip); el.src = url;
    return () => { el.removeAttribute("src"); URL.revokeObjectURL(url); };
  }, [clip]);
  const to = take.linkId === null ? (people.length === 1 ? people[0].label : "everyone you coach") : people.find((p) => p.id === take.linkId)?.label;
  const submit = async () => {
    if (busy || !clip) return; const job = begin(); setBusy(true); setError(null); player.current?.pause();
    try {
      const got = await sendNote(h, { id: take.id, linkId: take.linkId, day: todayIso(), title: take.title.trim() || "Today's session", seconds: take.seconds,
        words: take.words.trim() || null, items: take.items.map((i) => ({ ...i, cue: i.cue?.trim() || null })) }, clip, job.signal);
      if (got.ok) { room.keep(null); void room.refresh(true); }
      if (!job.alive()) return; job.done(); setBusy(false);
      if (got.ok) { onSent(); return; }
      if (got.code === "note_conflict") onEdit({ id: crypto.randomUUID() });
      setError(got.message);
    } catch { /* another account is signed in now */ }
  };
  const marked = take.items.filter((i) => i.at !== null).length;
  return <Stack gap={4}>
    <audio ref={player} controls preload="auto" className="w-full" aria-label="Your recording" />
    <Aside>{`${clockText(take.seconds)}${marked > 0 ? ` · ${marked} of ${take.items.length} lifts marked` : ""}`}</Aside>
    <label className="flex flex-col gap-1 text-caption text-muted">In writing, for anyone who can&apos;t listen (optional)
      <textarea rows={3} maxLength={1000} disabled={busy} className="well w-full resize-none px-4 py-3 text-body text-charcoal outline-none"
        value={take.words} onChange={(e) => onEdit({ words: e.target.value })} /></label>
    {error && <AlertLine text={error} />}
    {to === undefined ? <AlertLine text="This person no longer gets your notes. Record again and choose someone else." />
      : <Button ref={send} variant="primary" size="lg" block status={busy ? "pending" : "idle"} onClick={() => { void submit(); }}>{`Send to ${to}`}</Button>}
    {asking ? <Stack gap={2}><p className="m-0 text-body text-charcoal">Record over this one? It is gone after that.</p>
      <div className="flex flex-wrap gap-2"><Button ref={yes} variant="danger" onClick={onAgain}>Record over it</Button>
        <Button variant="ghost" onClick={() => setAsking(false)}>Keep it</Button></div></Stack>
      : <Button ref={again} variant="ghost" disabled={busy} onClick={() => setAsking(true)}>Record again</Button>}
  </Stack>;
}
