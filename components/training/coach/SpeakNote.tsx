"use client";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { tapFeedback } from "@/components/jados/phone-motion";
import Button from "@/components/ui/Button";
import { openMicRecorder, type MicRecorder } from "@/lib/capture-mic";
import { clockText, NOTE_SECONDS } from "@/lib/training/coach-notes";
import type { CoachRoom, Take } from "@/lib/training/coach-room";
import { focusAfter } from "../place";
import { AlertLine, Aside, Stack } from "../ui";
import { useWakeLock } from "../useWakeLock";

/** iPhones play MP4 only, so nothing else is recorded: a note no client can play is worse than a clear refusal. */
const MIC = { maxSeconds: NOTE_SECONDS, mimeTypes: ["audio/mp4;codecs=mp4a.40.2", "audio/mp4"], bitsPerSecond: 64_000 };
const HELP = { "permission-denied": "Microphone access is off. Allow it in Settings, then try again.",
  unsupported: "This browser can't record a note that plays on an iPhone. Use Safari or the JADOS app." };
/** Recording: what to talk about, and a tap on each lift as the coach reaches it, so the client can go straight there. */
export default function SpeakNote({ take, room, onEdit, onStop }: {
  take: Take; room: CoachRoom; onEdit: (patch: Partial<Take>) => void; onStop: () => void;
}) {
  const [elapsed, setElapsed] = useState(0);
  const [live, setLive] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const mic = useRef<MicRecorder | null>(null); const time = useRef(0); const stop = useRef<HTMLButtonElement>(null);
  const keep = useRef(onEdit);
  useEffect(() => { keep.current = onEdit; }, [onEdit]);
  useWakeLock(live);
  useEffect(() => { if (live) focusAfter(document.body, stop.current); }, [live]); // Not sooner: a button that is still disabled takes no focus.
  useEffect(() => {
    let here = true; time.current = 0; room.pause();
    void openMicRecorder({
      // Closing the sheet stops the recording but keeps it: it is handed to the room, not to this screen.
      onClip: (clip) => { mic.current = null;
        if (time.current >= 1 && clip.size > 0) keep.current({ clip, seconds: Math.min(NOTE_SECONDS, Math.round(time.current * 10) / 10) });
        else if (here) { setLive(false); setProblem("That was too short to keep. Try again."); } },
      onFailure: (reason) => { if (here) setProblem(HELP[reason]); },
      onElapsed: (s) => { time.current = s; if (here) setElapsed(s); },
    }, undefined, MIC).then((got) => {
      if (!here) { got?.cancel(); return; }
      mic.current = got; if (got) { setLive(true); tapFeedback("light"); }
    }, () => { if (here) setProblem(HELP.unsupported); });
    return () => { here = false; mic.current?.stop(); };
  }, [room, tries]);
  const { items } = take; const second = Math.floor(elapsed);
  const now = items.filter((i) => i.at !== null).sort((a, b) => (b.at ?? 0) - (a.at ?? 0))[0];
  const mark = (name: string) => { tapFeedback("select");
    onEdit({ items: items.map((i) => (i.name === name ? { ...i, at: i === now ? null : Math.floor(time.current) } : i)) }); };
  const left = NOTE_SECONDS - second;
  if (problem) return <Stack gap={4}><AlertLine text={problem} />
    <Button variant="primary" size="lg" block onClick={() => { setProblem(null); setLive(false); setElapsed(0); setTries((n) => n + 1); }}>Try again</Button>
    <Button variant="ghost" onClick={onStop}>Back</Button></Stack>;
  return <div className="voice-room">
    <div className="lift-ring voice-live" data-live={live || undefined} style={{ "--p": elapsed / NOTE_SECONDS } as CSSProperties}>
      <span className="lift-ring-time" role="timer" aria-label="Recorded so far">{clockText(second)}</span></div>
    <p role="status" className="voice-status m-0">{!live ? "Waiting for the microphone" : left <= 20 ? "Less than 20 seconds left" : now ? `On ${now.name}` : "Recording"}</p>
    <ul className="voice-prompts">{now ? <><li>{`Why ${now.name} today?`}</li><li>What should they feel?</li>{now.cue ? <li className="voice-prompt-cue">{`Watch for: ${now.cue}`}</li> : <li>One thing to watch for</li>}</>
      : <><li>Say good morning</li><li>What is today for?</li><li>How hard should it feel?</li></>}</ul>
    {items.length > 0 && <Stack gap={2}><Aside>Tap a lift as you reach it</Aside>
      <div className="train-pill-group" role="group" aria-label="Lifts in this note">{items.map((i) => (
        <button key={i.name} type="button" className="voice-mark" disabled={!live} aria-pressed={i === now} onClick={() => mark(i.name)}>
          {i.name}{i.at !== null && <span className="voice-time">{clockText(i.at)}</span>}</button>))}</div></Stack>}
    <Button ref={stop} variant="primary" size="lg" block disabled={!live} onClick={() => mic.current?.stop()}>Stop and listen</Button>
  </div>;
}
