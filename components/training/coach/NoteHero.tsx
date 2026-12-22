"use client";
import { useState, type CSSProperties } from "react";
import { tapFeedback } from "@/components/jados/phone-motion";
import Button from "@/components/ui/Button";
import Disclosure from "@/components/ui/Disclosure";
import { chapters, clockText, type CoachNote } from "@/lib/training/coach-notes";
import type { CoachRoom, Playback } from "@/lib/training/coach-room";
import { exerciseKey } from "@/lib/training/shared";
import type { Refusal, TrainingStore } from "../store";
import { AlertLine, MovementArt } from "../ui";

const bar = (values: Record<`--${string}`, number>) => values as CSSProperties;
/** What the coach recorded for today: one large play button, and a way straight to each exercise in it. */
export default function NoteHero({ note, more, room, playback, store, tz }: {
  note: CoachNote; more: number; room: CoachRoom; playback: Playback; store: TrainingStore; tz: string;
}) {
  const [refusal, setRefusal] = useState<Refusal>(null);
  const [starting, setStarting] = useState(false);
  const on = playback.id === note.id; const at = on ? playback.at : 0;
  const running = on && (playback.state === "playing" || playback.state === "loading");
  const parts = chapters(note);
  const part = running ? parts.find((c) => at >= c.from && at < c.to) : undefined;
  const toggle = () => { tapFeedback("light"); if (running) room.pause(); else void room.play(note); };
  const start = async () => {
    if (starting) return; setStarting(true);
    try { setRefusal(await store.startRoutine(tz, note.title, note.items.map((i) => i.name))); } finally { setStarting(false); }
  };
  const status = !on ? "" : playback.state === "loading" ? "Getting the recording" : playback.state === "tap" ? "Ready. Tap play again" : "";
  return <section className="voice-card" aria-label={`Voice note from ${note.from}`}>
    <div className="flex items-center justify-between gap-2">
      <span className="glass-pill glass-pill-compact">{note.heard > 0 ? "From your coach" : "New from your coach"}</span>
      <span className="voice-time" aria-hidden="true">{on && at > 0 ? `${clockText(at)} / ${clockText(note.seconds)}` : clockText(note.seconds)}</span></div>
    <div className="flex items-center gap-4">
      <button type="button" className="lift-ring voice-play" style={bar({ "--p": Math.min(1, at / note.seconds) })}
        aria-label={running ? "Pause the note" : `Play the note, ${clockText(note.seconds)}`} aria-busy={on && playback.state === "loading"} onClick={toggle}>
        <span className="voice-glyph" data-playing={running || undefined} aria-hidden="true" /></button>
      <div className="flex min-w-0 flex-col gap-1"><p className="train-mono-meta m-0 break-words">{note.from}</p>
        <h2 className="train-hero-title m-0 break-words">{note.title}</h2></div></div>
    <div className="voice-bar" aria-hidden="true">{parts.map((c) => (
      <span key={c.from} style={bar({ "--grow": c.to - c.from, "--p": Math.max(0, Math.min(1, (at - c.from) / (c.to - c.from))) })} />))}</div>
    <p role="status" className={status ? "voice-status m-0" : "sr-only"}>{status}</p>
    {on && playback.state === "failed" && <p role="alert" className="voice-status m-0">{playback.message}</p>}
    {note.items.length > 0 && <ul className="voice-chapters">{note.items.map((item) => {
      const said = parts.find((c) => c.name !== null && exerciseKey(c.name) === exerciseKey(item.name));
      const body = <><span className="voice-art"><MovementArt exercise={item.name} size="sm" decorative /></span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5"><strong className="break-words text-body font-semibold">{item.name}</strong>
          {item.cue && <span className="voice-cue">{item.cue}</span>}</span>
        {said && <span className="voice-time">{clockText(said.from)}</span>}</>;
      return <li key={item.name}>{said ? <button type="button" className="voice-chapter" aria-current={part === said ? "true" : undefined}
        aria-label={`Play from ${item.name}, ${clockText(said.from)}${item.cue ? `. ${item.cue}` : ""}`}
        onClick={() => { tapFeedback("select"); void room.play(note, said.from); }}>{body}</button>
        : <div className="voice-chapter">{body}</div>}</li>;
    })}</ul>}
    {note.words && <Disclosure variant="row" size="sm" divider title="In writing"><p className="voice-written m-0">{note.words}</p></Disclosure>}
    {refusal && <AlertLine text={refusal.message} />}
    <div className="flex flex-wrap gap-2">
      {note.items.length > 0 && <Button variant="primary" size="lg" className="flex-1" aria-busy={starting || undefined}
        onClick={() => { void start(); }}>Start this lift</Button>}
      {more > 0 && <Button variant="secondary" size="lg" onClick={() => room.show({ kind: "coaching" })}>{`${more} more`}</Button>}</div>
  </section>;
}
