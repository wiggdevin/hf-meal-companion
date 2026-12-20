"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { CaptureGlyph } from "@/components/CaptureGlyph";
import { PERMISSION_COPY } from "@/lib/coach/dictation";
import { HoldController, type HoldView } from "@/lib/coach/hold";
import { latestCallbackPorts, type HoldCallbacks } from "@/lib/coach/hold-ports";
import { micAvailable } from "@/lib/coach/speech-api";
import { dictationIo } from "@/lib/voice/dictation-io";

export const MIC_UNAVAILABLE_COPY = "Voice is not available here. Type it instead.";
export const MIC_OFF_COPY = "Microphone access is off. Type it instead, or allow it in Settings.";
type DictateMicProps = { readBox: () => string; writeBox: (text: string) => void; disabled: boolean; onView: (view: HoldView) => void };
const noSub = (): (() => void) => () => {};
export const useMicAvailable = (): boolean => useSyncExternalStore(noSub, micAvailable, () => false);
export const StopGlyph = () => <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="2" /></svg>;
export const dictationCopy = (notice: string | null): string | null =>
  notice === null ? null : notice === PERMISSION_COPY ? MIC_OFF_COPY : notice.replace("Tap Record", "Tap the mic");
export const dictationStatus = (view: HoldView): string | null =>
  view.busy ? "Writing it down…" : view.recording ? `Recording, ${view.secondsLeft} s left. Tap the mic to stop.`
    : view.listening ? "Listening. Tap the mic when you are done." : view.settling ? "Finishing…" : null;

export function useHoldMic(callbacks: HoldCallbacks, timing?: ConstructorParameters<typeof HoldController>[1]): HoldController {
  const [{ hold, update }] = useState(() => {
    const built = latestCallbackPorts({ readBox: callbacks.readBox, writeBox: callbacks.writeBox, publish: () => {} }, dictationIo());
    return { update: built.update, hold: new HoldController(built.ports, timing) };
  });
  useEffect(() => { update(callbacks); });
  useEffect(() => {
    const end = () => hold.cancel(), hidden = () => { if (document.visibilityState === "hidden") hold.cancel(); };
    window.addEventListener("pagehide", end); document.addEventListener("visibilitychange", hidden);
    return () => { window.removeEventListener("pagehide", end); document.removeEventListener("visibilitychange", hidden); hold.cancel(); };
  }, [hold]);
  return hold;
}

export default function DictateMic({ readBox, writeBox, disabled, onView }: DictateMicProps) {
  const [view, setView] = useState<HoldView | null>(null);
  const hold = useHoldMic({ readBox, writeBox, publish: (next) => { setView(next); onView(next); } }, null);
  const mode = view?.busy || view?.settling ? "busy" : view?.listening ? "stop" : "record";
  const label = mode === "busy" ? "Writing down what you said" : mode === "stop" ? "Stop dictation" : "Say what you ate";
  return (
    <button type="button" disabled={mode !== "stop" && disabled} aria-disabled={mode === "busy" ? true : undefined}
      aria-label={label} aria-pressed={mode === "busy" ? undefined : mode === "stop"}
      onClick={() => { const cur = hold.view(); if (mode === "stop" && cur.listening) hold.release(); else if (mode === "record" && !cur.locked) hold.press(); }}
      className={`tap flex shrink-0 items-center justify-center rounded-full disabled:opacity-40 ${mode === "stop" ? "text-charcoal coach-recording-button" : "text-on-primary"}`}
      style={{ width: 44, height: 44, background: mode === "stop" ? "var(--color-alert)" : "var(--grad-ink)" }}>
      {mode === "busy" ? <span aria-hidden="true">…</span>
        : mode === "stop" ? (view?.recording ? <span className="text-caption font-normal tabular-nums">{view.secondsLeft}</span> : <StopGlyph />) : <CaptureGlyph method="voice" size={20} />}
    </button>
  );
}
