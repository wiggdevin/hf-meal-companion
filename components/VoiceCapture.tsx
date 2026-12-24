"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { arc, ticks, tracer } from "@/lib/gauge";
import Button from "@/components/ui/Button";
import { MAX_RECORDING_SECONDS, openMicRecorder, unsupportedCopy, type MicRecorder } from "@/lib/capture-mic";

export { classifyMicError, unsupportedCopy } from "@/lib/capture-mic";

const SIZE = 100;
const ARC_R = 40;
const STROKE = 6;
type Phase = "idle" | "recording" | "ready" | "unsupported" | "permission-denied";

function CountdownRing({ elapsed }: { elapsed: number }) {
  const c = SIZE / 2;
  const pct = Math.min(1, elapsed / MAX_RECORDING_SECONDS);
  const { circumference, dashoffset } = arc(ARC_R, pct);
  const dot = tracer(c, c, ARC_R, pct);
  return (
    <div className="relative" style={{ width: SIZE, height: SIZE }}>
      <svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden="true" className="absolute inset-0 overflow-visible">
        {ticks(c, c, 44, 49, 30).map((t, i) => <line key={i} x1={t.x1} y1={t.y1} x2={t.x2} y2={t.y2} stroke="rgba(0,0,0,0.12)" strokeWidth={2} strokeLinecap="round" />)}
        <circle cx={c} cy={c} r={30} fill="none" stroke="rgba(0,0,0,0.12)" strokeWidth={1.5} strokeDasharray="3 6" />
        <circle cx={c} cy={c} r={ARC_R} fill="none" stroke="rgba(0,0,0,0.05)" strokeWidth={STROKE} />
        <circle cx={c} cy={c} r={ARC_R} fill="none" stroke="var(--color-text-primary)" strokeWidth={STROKE} strokeLinecap="round"
          strokeDasharray={circumference} strokeDashoffset={dashoffset} transform={`rotate(-90 ${c} ${c})`} />
        <circle cx={dot.x} cy={dot.y} r={4} fill="var(--color-text-primary)" />
      </svg>
      <div className="absolute inset-0 flex items-center justify-center">
        <span className="text-heading font-light text-charcoal tabular-nums">{Math.max(0, Math.ceil(MAX_RECORDING_SECONDS - elapsed))}</span>
      </div>
    </div>
  );
}

export function RecordButton({ onPointerDown, onPointerUp, disabled }: { onPointerDown: () => void; onPointerUp: () => void; disabled: boolean }) {
  return (
    <button type="button" onPointerDown={onPointerDown} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onPointerLeave={onPointerUp}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (!e.repeat) onPointerDown(); } }}
      onKeyUp={(e) => { if (e.key === "Enter" || e.key === " ") onPointerUp(); }}
      disabled={disabled} aria-label="Hold to record"
      className="tap flex items-center justify-center rounded-full border border-charcoal/20 text-on-primary disabled:opacity-40"
      style={{ width: 88, height: 88, touchAction: "none", background: "var(--grad-ink)", boxShadow: "inset 0 1px 1px rgba(255,255,255,0.12), 0 6px 12px -4px rgba(0,0,0,0.3)" }}>
      <svg width="28" height="28" viewBox="0 0 24 24" fill="none" aria-hidden="true" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <rect x="9" y="3" width="6" height="12" rx="3" /><path d="M5 11a7 7 0 0 0 14 0" /><path d="M12 18v3" />
      </svg>
    </button>
  );
}

export default function VoiceCapture({ onReady, busy = false }: { onReady: (clip: Blob) => void; busy?: boolean }) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [elapsed, setElapsed] = useState(0);
  const [clipUrl, setClipUrl] = useState<string | null>(null);
  const recorder = useRef<MicRecorder | null>(null);
  const clip = useRef<Blob | null>(null);
  const held = useRef<object | null>(null);
  const stop = useCallback(() => { recorder.current?.stop(); recorder.current = null; }, []);

  useEffect(() => () => { held.current = null; recorder.current?.cancel(); recorder.current = null; if (clipUrl !== null) URL.revokeObjectURL(clipUrl); }, [clipUrl]);

  async function handlePointerDown() {
    if (busy || phase === "recording") return;
    const press = held.current = {}; setElapsed(0);
    const next = await openMicRecorder({
      onClip: (blob) => { clip.current = blob; setClipUrl((old) => { if (old !== null) URL.revokeObjectURL(old); return URL.createObjectURL(blob); }); setPhase("ready"); },
      onFailure: (reason) => setPhase(reason),
      onElapsed: setElapsed,
    });
    if (next === null) return;
    // Permission prompt may lift the finger before getUserMedia resolves, and a second press opens its own recorder.
    if (held.current !== press) { next.cancel(); return; }
    recorder.current = next; clip.current = null; setPhase("recording");
  }

  if (phase === "unsupported" || phase === "permission-denied") {
    return <p className="text-caption font-normal text-graphite">{unsupportedCopy(phase)}</p>;
  }

  return (
    <div className="flex flex-col items-center gap-4">
      {phase === "recording" && <CountdownRing elapsed={elapsed} />}
      {phase !== "ready" && <RecordButton onPointerDown={() => void handlePointerDown()} onPointerUp={() => { held.current = null; stop(); }} disabled={busy} />}
      <p className="text-tiny font-normal text-muted">{phase === "recording" ? "Listening. Let go when you are done." : "Hold the button and say what you ate."}</p>
      {phase === "ready" && clipUrl !== null && (
        <div className="flex w-full flex-col items-center gap-3">
          <audio controls src={clipUrl} className="w-full" />
          <Button variant="primary" size="lg" block status={busy ? "pending" : undefined} onClick={() => { if (clip.current !== null) onReady(clip.current); }}>Use this clip</Button>
          <Button variant="tertiary" block disabled={busy} onClick={() => { setPhase("idle"); setElapsed(0); }}>Record again</Button>
        </div>
      )}
    </div>
  );
}
