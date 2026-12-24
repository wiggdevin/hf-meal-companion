"use client";
import { tapFeedback } from "@/components/jados/phone-motion";
import type { AccountHandle } from "@/lib/device/account";
import { todayIso } from "@/lib/settings/date";
import { chapterEnd, clockText, coachOn } from "@/lib/training/coach-notes";
import { useCoachRoom } from "./useRoom";

const nowMs = () => Date.now();
/** On the live lift: what the coach said about this very movement, one tap away. While a note plays, always a way to stop it. */
export default function CoachOnStage({ h, exercise, resting, onAway }: { h: AccountHandle; exercise: string; resting: boolean; onAway: (pressed: Element) => void }) {
  const { room, view: { feed, playback } } = useCoachRoom(h);
  const running = playback.state === "playing" || playback.state === "loading";
  const said = feed && coachOn(feed.notes, exercise, todayIso(), nowMs());
  const speaking = running ? feed?.notes.find((n) => n.id === playback.id) : undefined;
  if (!speaking && (!said || resting)) return null;
  const from = said && !resting ? said.item.at : null;
  const to = said && from !== null ? chapterEnd(said.note, from) : null;
  const here = said && playback.id === said.note.id;
  const note = here && playback.state === "tap" ? "Ready. Tap again" : here && playback.state === "failed" ? playback.message : null;
  return <div className="voice-stage">
    {speaking ? <button type="button" className="voice-pill" onClick={(e) => { room.pause(); if (from === null) onAway(e.currentTarget); }}>
      <span className="voice-glyph" data-playing="true" aria-hidden="true" /><span className="truncate">{`Pause ${speaking.from}`}</span></button>
      : said && from !== null && to !== null && <button type="button" className="voice-pill"
        aria-label={`Hear ${said.note.from} on ${exercise}, ${clockText(to - from)}`}
        onClick={() => { tapFeedback("light"); void room.play(said.note, from, to); }}>
        <span className="voice-glyph" aria-hidden="true" /><span className="truncate">{`${said.note.from} on this`}</span>
        <span className="voice-time">{clockText(to - from)}</span></button>}
    {!resting && said?.item.cue && <p className="voice-stage-cue m-0">{said.item.cue}</p>}
    {note && <p role="status" className="voice-stage-cue m-0">{note}</p>}
  </div>;
}
