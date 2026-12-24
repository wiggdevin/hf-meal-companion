"use client";

import { useEffect, useRef, useState } from "react";
import { CaptureGlyph } from "@/components/CaptureGlyph";
import { StopGlyph, useHoldMic, useMicAvailable } from "@/components/DictateMic";
import type { HoldView } from "@/lib/coach/hold";
import { SendGlyph } from "@/components/coach/round-button";
import type { ActionFeedbackPhase } from "@/components/ui/ActionFeedback";

export type CoachMicProps = {
  /** False while the ask field is folded away: Stop is out of reach then, so the microphone must not stay on. */
  open: boolean;
  readBox: () => string; writeBox: (text: string) => void; disabled: boolean; onSend: (text: string) => void;
  readyToSend: boolean; reviewNeeded: boolean; onReviewNeeded: (needed: boolean) => void;
  onRecordPointerDown: () => void; onRecordPointerDone: () => void;
  onActionPointerUp: (event: import("react").PointerEvent<HTMLElement>) => boolean;
  onActionStart: () => void; onActionClick: (detail: number) => boolean;
  onListening: (locked: boolean) => void; onNotice: (copy: string | null) => void;
  sendFeedbackState?: ActionFeedbackPhase; sendFeedbackClassName?: string;
};
const IDLE: HoldView = { locked: false, listening: false, recording: false, secondsLeft: 0, busy: false, settling: false, notice: null };

export default function CoachMic({
  open, readBox, writeBox, disabled, onSend, readyToSend, reviewNeeded, onReviewNeeded,
  onRecordPointerDown, onRecordPointerDone, onActionPointerUp, onActionStart, onActionClick,
  onListening, onNotice, sendFeedbackState, sendFeedbackClassName,
}: CoachMicProps) {
  const [view, setView] = useState<HoldView>(IDLE);
  const wasLocked = useRef(false), manualStop = useRef(false), reviewPending = useRef(false);
  const activationMode = useRef<"busy" | "stop" | "review" | "send" | "record" | null>(null);
  const available = useMicAvailable();
  const hold = useHoldMic({
    readBox, writeBox,
    publish: (next) => {
      if (wasLocked.current && !next.locked) {
        reviewPending.current = !manualStop.current && Boolean(readBox().trim());
        onReviewNeeded(reviewPending.current); manualStop.current = false;
      }
      wasLocked.current = next.locked; setView(next); onListening(next.locked); onNotice(next.notice);
    },
  });

  useEffect(() => {
    const cur = hold.view();
    // Nothing said until now is lost: a recorded clip is still written down, and words already heard stay in the box to review.
    if (!open && cur.listening && !cur.busy) { if (cur.recording) hold.release(); else hold.cancel(); }
  }, [open, hold]);

  const feedbackActive = !view.listening && (sendFeedbackState === "pending" || sendFeedbackState === "success");
  const mode = view.busy || view.settling ? "busy" : view.listening ? "stop" : feedbackActive ? "send" : reviewNeeded ? "review" : readyToSend ? "send" : "record";
  if (!available && mode === "record") return null;
  const ariaLabel = mode === "busy" ? (view.busy ? "Transcribing voice message" : "Finishing recording")
    : mode === "stop" ? "Stop recording" : mode === "review" ? "Review recording"
      : mode === "send" ? (feedbackActive ? (sendFeedbackState === "pending" ? "Sending message" : "Message sent") : "Send") : "Record message";

  return (
    <button type="button" data-composer-action data-composer-main data-feedback-state={feedbackActive ? sendFeedbackState : undefined}
      onPointerDown={() => { onActionStart(); activationMode.current = mode; if (mode === "record") onRecordPointerDown(); }}
      onPointerUp={(e) => { if (onActionPointerUp(e)) activationMode.current = null; }}
      onPointerLeave={(e) => { if (e.buttons !== 0) { activationMode.current = null; onRecordPointerDone(); } }}
      onPointerCancel={() => { activationMode.current = null; onRecordPointerDone(); }}
      onBlur={() => { activationMode.current = null; }}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { if (e.repeat) e.preventDefault(); else { onActionStart(); activationMode.current = mode; } } }}
      onClick={(e) => {
        const startedAs = activationMode.current; activationMode.current = null;
        if (onActionClick(e.detail) || (startedAs && startedAs !== mode)) return;
        const cur = hold.view();
        if (mode === "send" && !cur.locked && !reviewPending.current && e.detail <= 1 && !feedbackActive) onSend(readBox());
        else if (mode === "review" && !cur.locked && reviewPending.current) { reviewPending.current = false; onReviewNeeded(false); }
        else if (mode === "record" && !cur.locked && !reviewPending.current) { manualStop.current = false; hold.press(); }
        else if (mode === "stop" && cur.listening) { manualStop.current = true; hold.release(); }
      }}
      disabled={(mode !== "stop" && disabled) || feedbackActive} aria-disabled={mode === "busy" ? true : undefined}
      aria-busy={feedbackActive && sendFeedbackState === "pending" ? true : undefined}
      aria-label={ariaLabel} aria-pressed={mode === "record" || mode === "stop" ? mode === "stop" : undefined}
      className={`tap flex h-11 w-11 shrink-0 items-center justify-center rounded-full disabled:opacity-40 ${mode === "stop" ? "text-charcoal coach-recording-button" : "text-on-primary"}${feedbackActive && sendFeedbackClassName ? ` ${sendFeedbackClassName}` : ""}`}
      style={{ background: mode === "stop" ? "var(--color-alert)" : "var(--grad-ink)" }}>
      {mode === "busy" ? <span aria-hidden="true">…</span> : mode === "send" ? <SendGlyph /> : mode === "review" ? (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 12s3-5 8-5 8 5 8 5-3 5-8 5-8-5-8-5Z" /><circle cx="12" cy="12" r="2" />
        </svg>
      ) : mode === "stop" ? <span className="tabular-nums text-caption font-normal">{view.recording ? view.secondsLeft : <StopGlyph />}</span> : <CaptureGlyph method="voice" size={20} />}
    </button>
  );
}
