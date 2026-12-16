"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import { tapFeedback } from "@/components/jados/phone-motion";
import type { AccountHandle } from "@/lib/device/account";
import {
  keepIntervalState, readIntervalState,
  type IntervalPhase, type IntervalTimerState,
} from "@/lib/training/device-prefs";
import { clockText } from "@/lib/training/figures";
import { useCountdown } from "./useClock";

const READY_SECONDS = 5;
const RING_RADIUS = 46;

export type IntervalTimerProps = {
  h: AccountHandle;
  sessionId: string;
  workSeconds: number;
  restSeconds: number;
  totalRounds: number;
  holdOnly?: boolean;
  includeReady?: boolean;
};

const PHASE_LABEL: Record<IntervalPhase, string> = {
  ready: "GET READY",
  work: "WORK",
  rest: "REST",
};

function makePhaseState(
  phase: IntervalPhase,
  round: number,
  totalRounds: number,
  workSeconds: number,
  restSeconds: number,
  nowMs: number,
): IntervalTimerState {
  const phaseSeconds = phase === "ready" ? READY_SECONDS : phase === "work" ? workSeconds : restSeconds;
  return {
    phase,
    round,
    totalRounds,
    workSeconds,
    restSeconds,
    phaseSeconds,
    endsAt: new Date(nowMs + phaseSeconds * 1000).toISOString(),
  };
}

/**
 * Lock-safe interval / timed-hold player (Blueprint §2.6).
 * Persists `endsAt` in `device-prefs.ts` and ticks through `useCountdown`, announcing only phase
 * transitions via `role="status"` while keeping the live `role="timer"` readout quiet.
 */
export default function IntervalTimer({
  h,
  sessionId,
  workSeconds,
  restSeconds,
  totalRounds,
  holdOnly = false,
  includeReady = true,
}: IntervalTimerProps) {
  const [state, setState] = useState<IntervalTimerState | null>(() => readIntervalState(h, sessionId));
  const [announcement, setAnnouncement] = useState("");
  const handledEndRef = useRef<string>("");

  const paused = state?.pausedLeftSeconds !== undefined;
  const resetKey = state && !paused ? `${state.phase}:${state.round}:${state.endsAt}` : "";
  const maxMs = state ? state.phaseSeconds * 1000 : 0;
  const rawRemainingMs = (now: Date) => {
    if (!state || paused) return 0;
    return Date.parse(state.endsAt) - now.getTime();
  };
  const ticked = useCountdown(rawRemainingMs, resetKey, maxMs);
  const left = !state ? 0 : paused ? state.pausedLeftSeconds! : ticked;

  const persist = (next: IntervalTimerState | null) => {
    setState(next);
    keepIntervalState(h, sessionId, next);
  };

  function advancePhase(current: IntervalTimerState, nowMs: number) {
    tapFeedback("select");
    if (current.phase === "ready") {
      setAnnouncement(holdOnly ? "Hold started." : `Round ${current.round} work started.`);
      persist(makePhaseState("work", current.round, current.totalRounds, current.workSeconds, current.restSeconds, nowMs));
      return;
    }
    if (current.phase === "work") {
      if (current.restSeconds > 0 && current.round < current.totalRounds) {
        setAnnouncement("Rest started.");
        persist(makePhaseState("rest", current.round, current.totalRounds, current.workSeconds, current.restSeconds, nowMs));
        return;
      }
      if (current.round < current.totalRounds) {
        const nextRound = current.round + 1;
        setAnnouncement(`Round ${nextRound} started.`);
        persist(makePhaseState("work", nextRound, current.totalRounds, current.workSeconds, current.restSeconds, nowMs));
        return;
      }
      setAnnouncement("Interval rounds complete.");
      persist(null);
      return;
    }
    // phase === "rest"
    if (current.round < current.totalRounds) {
      const nextRound = current.round + 1;
      setAnnouncement(`Round ${nextRound} work started.`);
      persist(makePhaseState("work", nextRound, current.totalRounds, current.workSeconds, current.restSeconds, nowMs));
      return;
    }
    setAnnouncement("Interval rounds complete.");
    persist(null);
  }

  useEffect(() => {
    if (!state || paused || left > 0) return;
    const token = `${state.phase}:${state.round}:${state.endsAt}`;
    if (handledEndRef.current === token) return;
    handledEndRef.current = token;
    const id = window.setTimeout(() => advancePhase(state, Date.now()), 0);
    return () => window.clearTimeout(id);
  });

  function handleStart() {
    tapFeedback("select");
    const firstPhase: IntervalPhase = includeReady ? "ready" : "work";
    setAnnouncement(includeReady ? "Get ready." : "Work started.");
    persist(makePhaseState(firstPhase, 1, totalRounds, workSeconds, restSeconds, Date.now()));
  }

  function handleTogglePause() {
    if (!state) return;
    tapFeedback("light");
    if (paused) {
      const resumeSeconds = Math.max(1, state.pausedLeftSeconds ?? state.phaseSeconds);
      persist({
        ...state,
        endsAt: new Date(Date.now() + resumeSeconds * 1000).toISOString(),
        pausedLeftSeconds: undefined,
      });
    } else {
      persist({ ...state, pausedLeftSeconds: Math.max(1, left) });
    }
  }

  function handleReset() {
    tapFeedback("light");
    setAnnouncement("Interval timer cleared.");
    persist(null);
  }

  const progress = state && state.phaseSeconds > 0
    ? Math.max(0, Math.min(1, left / state.phaseSeconds))
    : 0;
  const ringStyle = { "--p": progress } as CSSProperties;
  const phaseLabel = state ? (holdOnly && state.phase === "work" ? "HOLD" : PHASE_LABEL[state.phase]) : "READY";

  return (
    <CardFrame size="sm" tone="ink">
      <p role="status" className="sr-only">{announcement}</p>
      <div className="train-rest-ring-row">
        <div className="timer-ring" style={ringStyle}>
          <svg viewBox="0 0 104 104" aria-hidden="true">
            <circle className="timer-ring-track" cx="52" cy="52" r={RING_RADIUS} />
            <circle className="timer-ring-progress" cx="52" cy="52" r={RING_RADIUS} />
          </svg>
          <div className="timer-ring-readout">
            <span className="train-mono-meta">{phaseLabel}</span>
            <p role="timer" aria-label="Interval time left" className="numeral m-0 text-numeral-md">
              {clockText(state ? left : workSeconds)}
            </p>
            <span className="text-tiny text-muted">
              {state ? `Round ${state.round} of ${state.totalRounds}` : `${totalRounds} rounds`}
            </span>
          </div>
        </div>

        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <p className="m-0 text-caption text-muted">
            {holdOnly
              ? `${workSeconds} s hold · ${restSeconds} s transition`
              : `${workSeconds} s work · ${restSeconds} s rest`}
          </p>
          <div className="flex flex-wrap gap-2">
            {!state ? (
              <Button variant="primary" size="sm" onClick={handleStart}>
                {includeReady ? "Start (5 s ready)" : "Start interval"}
              </Button>
            ) : (
              <>
                <Button variant="secondary" size="sm" onClick={handleTogglePause}>
                  {paused ? "Resume timer" : "Pause timer"}
                </Button>
                <Button variant="secondary" size="sm" onClick={() => advancePhase(state, Date.now())}>
                  Next phase
                </Button>
                <Button variant="ghost" size="sm" onClick={handleReset}>
                  Reset
                </Button>
              </>
            )}
          </div>
        </div>
      </div>
    </CardFrame>
  );
}
