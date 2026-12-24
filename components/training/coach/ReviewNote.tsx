"use client";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { tapFeedback } from "@/components/jados/phone-motion";
import Button from "@/components/ui/Button";
import type { AccountHandle } from "@/lib/device/account";
import { todayIso } from "@/lib/settings/date";
import { chapters, clockText, type CoachFeed } from "@/lib/training/coach-notes";
import { sendNote } from "@/lib/training/coach-notes-client";
import { forWhom, type CoachRoom, type Take } from "@/lib/training/coach-room";
import NoteFor from "./NoteFor";
import { AlertLine, Stack, useAbortSlot, useFocusSwap } from "../ui";

const bar = (values: Record<`--${string}`, number>) => values as CSSProperties;
/** The coach hears it as the client will, and can tap each lift to check it starts in the right place. */
export default function ReviewNote({ h, take, people, room, onEdit, onAgain, onDiscard }: {
  h: AccountHandle; take: Take; people: CoachFeed["clients"]; room: CoachRoom;
  onEdit: (patch: Partial<Take>) => void; onAgain: () => void; onDiscard: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const [at, setAt] = useState(0);
  const [running, setRunning] = useState(false);
  const [silent, setSilent] = useState(false);
  const player = useRef<HTMLAudioElement>(null); const send = useRef<HTMLButtonElement>(null);
  const yes = useRef<HTMLButtonElement>(null); const again = useRef<HTMLButtonElement>(null);
  const { begin } = useAbortSlot(h);
  const { clip } = take;
  const busy = take.state === "sending"; // This and what went wrong are kept with the recording: a sheet closed and opened again still knows.
  useFocusSwap(asking, yes, again);
  useEffect(() => { send.current?.focus(); }, []);
  useEffect(() => {
    const el = player.current; if (!clip || !el) return;
    const url = URL.createObjectURL(clip); el.src = url;
    return () => { el.pause(); el.removeAttribute("src"); el.load(); URL.revokeObjectURL(url); };
  }, [clip]);
  const to = forWhom(take, people);
  const submit = async () => {
    if (busy || !clip) return; const job = begin(); room.edit({ state: "sending", problem: null }); player.current?.pause();
    try {
      const got = await sendNote(h, { id: take.id, linkId: take.linkId, day: todayIso(), title: take.title.trim() || "Today's session",
        words: take.words.trim() || null, items: take.items.map((i) => ({ ...i, cue: i.cue?.trim() || null })) }, clip, job.signal);
      // The list may have told already, and another recording may be under way by now.
      if (room.snapshot().take?.id === take.id) room.edit(got.ok ? { state: "sent" } : { state: undefined, problem: got.message,
        ...(got.code === "note_conflict" && { id: crypto.randomUUID() }) });
      void room.refresh(true); // After a failure too: the note may be there although its answer was lost, and the list knows.
      if (job.alive()) job.done();
    } catch { /* another account is signed in now */ }
  };
  const marked = take.items.filter((i) => i.at !== null).length;
  const play = (from?: number) => {
    const el = player.current; if (!el) return; setSilent(false);
    if (from === undefined && running) { el.pause(); return; }
    if (from !== undefined) { el.currentTime = from; setAt(from); }
    Promise.resolve(el.play()).catch((e: unknown) => { if ((e as { name?: unknown } | null)?.name !== "AbortError") setSilent(true); });
  };
  const parts = chapters(take);
  return <Stack gap={4}>
    <section className="voice-card" aria-label="Your recording">
      <audio ref={player} preload="auto" hidden onPlay={() => setRunning(true)} onPause={() => setRunning(false)}
        onTimeUpdate={(e) => setAt(e.currentTarget.currentTime)} onEnded={() => { setRunning(false); setAt(0); }} />
      <div className="flex items-center gap-4">
        <button type="button" className="lift-ring voice-play voice-play-sm" style={bar({ "--p": Math.min(1, at / take.seconds) })}
          aria-label={running ? "Pause your recording" : `Play your recording, ${clockText(take.seconds)}`} onClick={() => { tapFeedback("light"); play(); }}>
          <span className="voice-glyph" data-playing={running || undefined} aria-hidden="true" /></button>
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <span className="voice-time" aria-hidden="true">{at > 0 ? `${clockText(at)} / ${clockText(take.seconds)}` : clockText(take.seconds)}</span>
          <div className="voice-bar" aria-hidden="true">{parts.map((c) => (
            <span key={c.from} style={bar({ "--grow": c.to - c.from, "--p": Math.max(0, Math.min(1, (at - c.from) / (c.to - c.from))) })} />))}</div></div></div>
      {marked > 0 && <div className="train-pill-group" role="group" aria-label="Check where each lift starts">{parts.map((c) => c.name !== null && (
        <button key={c.from} type="button" className="voice-mark" aria-pressed={at >= c.from && at < c.to && at > 0}
          aria-label={`Play from ${c.name}, ${clockText(c.from)}`} onClick={() => { tapFeedback("select"); play(c.from); }}>
          {c.name}<span className="voice-time">{clockText(c.from)}</span></button>))}</div>}
      {take.items.length > 0 && <p className="voice-status m-0">{marked === take.items.length ? "Every lift is marked" : `${marked} of ${take.items.length} lifts marked`}</p>}
      {silent && <p role="alert" className="voice-status m-0">Your recording could not be played here. Tap play again.</p>}
    </section>
    <label className="flex flex-col gap-1 text-caption text-muted">In writing, for anyone who can&apos;t listen (optional)
      <textarea rows={3} maxLength={1000} disabled={busy} className="well w-full resize-none px-4 py-3 text-body text-charcoal outline-none"
        value={take.words} onChange={(e) => onEdit({ words: e.target.value })} /></label>
    {take.problem && <AlertLine text={take.problem} />}
    {/* Another listener is another note: the first may have arrived without this phone hearing back. */}
    {to === null && !busy ? <><AlertLine text="This person no longer gets your notes. Choose who it is for now, or delete it below." />
      <NoteFor linkId={take.linkId} people={people} onChange={(linkId) => onEdit({ linkId, id: crypto.randomUUID() })} /></>
      : <Button ref={send} variant="primary" size="lg" block status={busy ? "pending" : "idle"} onClick={() => { void submit(); }}>{`Send to ${to ?? "them"}`}</Button>}
    {asking ? <Stack gap={2}><p className="m-0 text-body text-charcoal">Record over this one, or delete it? Either way it is gone after that.</p>
      <div className="flex flex-wrap gap-2"><Button ref={yes} variant="danger" disabled={busy} onClick={onAgain}>Record over it</Button>
        <Button variant="secondary" disabled={busy} onClick={onDiscard}>Delete it</Button>
        <Button variant="ghost" onClick={() => setAsking(false)}>Keep it</Button></div></Stack>
      : <Button ref={again} variant="ghost" disabled={busy} onClick={() => { setAsking(true); void room.refresh(true); }}>Record again or delete</Button>}
  </Stack>;
}
