"use client";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { flushSync } from "react-dom";
import { tapFeedback } from "@/components/jados/phone-motion";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import type { AccountHandle } from "@/lib/device/account";
import { keepIntervalState, readIntervalState, type IntervalPhase, type IntervalTimerState } from "@/lib/training/device-prefs";
import { clockText } from "@/lib/training/figures";
import { focusAfter } from "./place";
import { Aside, BtnRow, TimerRing } from "./ui";
import { useCountdown } from "./useClock";

const PHASE_LABEL: Record<IntervalPhase, string> = { ready: "GET READY", work: "WORK", rest: "REST" };
export type IntervalTimerProps = {
  h: AccountHandle; sessionId: string; workSeconds: number; restSeconds: number; totalRounds: number;
  holdOnly?: boolean; includeReady?: boolean; /** Told of every phase, and null when the timer is cleared or gone. */ onState?: (state: IntervalTimerState | null) => void;
};
const makePhase = (phase: IntervalPhase, round: number,
  { totalRounds, workSeconds, restSeconds }: Pick<IntervalTimerState, "totalRounds" | "workSeconds" | "restSeconds">,
  nowMs: number): IntervalTimerState => {
  const phaseSeconds = phase === "ready" ? 5 : phase === "work" ? workSeconds : restSeconds;
  return { phase, round, totalRounds, workSeconds, restSeconds, phaseSeconds, endsAt: new Date(nowMs + phaseSeconds * 1000).toISOString() };
};
/** Lock-safe interval / timed-hold player persisting `endsAt` in `device-prefs.ts`. */
export default function IntervalTimer({
  h, sessionId, workSeconds, restSeconds, totalRounds, holdOnly = false, includeReady = true, onState,
}: IntervalTimerProps) {
  const [state, setState] = useState<IntervalTimerState | null>(() => readIntervalState(h, sessionId));
  const [announcement, setAnnouncement] = useState("");
  const handled = useRef("");
  useEffect(() => { onState?.(state); return () => onState?.(null); }, [state, onState]);
  const paused = state?.pausedLeftSeconds !== undefined;
  const resetKey = state && !paused ? `${state.phase}:${state.round}:${state.endsAt}` : "";
  const ticked = useCountdown((now) => (!state || paused ? 0 : Date.parse(state.endsAt) - now.getTime()),
    resetKey, state ? state.phaseSeconds * 1000 : 0);
  const left = !state ? 0 : paused ? state.pausedLeftSeconds! : ticked;
  const persist = (next: IntervalTimerState | null) => { setState(next); keepIntervalState(h, sessionId, next); };
  const advance = (cur: IntervalTimerState, nowMs: number) => {
    tapFeedback("select");
    if (cur.phase === "ready") {
      setAnnouncement(holdOnly ? "Hold started." : `Round ${cur.round} work started.`); persist(makePhase("work", cur.round, cur, nowMs));
    } else if (cur.phase === "work" && cur.restSeconds > 0 && cur.round < cur.totalRounds) {
      setAnnouncement("Rest started."); persist(makePhase("rest", cur.round, cur, nowMs));
    } else if (cur.round < cur.totalRounds) {
      const r = cur.round + 1; setAnnouncement(cur.phase === "rest" ? `Round ${r} work started.` : `Round ${r} started.`);
      persist(makePhase("work", r, cur, nowMs));
    } else { setAnnouncement("Interval rounds complete."); persist(null); }
  };
  const starter = useRef<HTMLButtonElement>(null), controls = useRef<HTMLDivElement>(null);
  /** Its own buttons go once it is cleared or over, and Start takes their place. */
  const swap = (pressed: Element, run: () => void) => { flushSync(run); if (starter.current) focusAfter(pressed, starter.current); };
  useEffect(() => {
    if (!state || paused || left > 0) return;
    const tok = `${state.phase}:${state.round}:${state.endsAt}`; if (handled.current === tok) return;
    // Marked only once it runs: a render in between cancels this and schedules it again.
    const id = window.setTimeout(() => {
      const at = document.activeElement, next = () => advance(state, Date.now()); handled.current = tok;
      if (at && controls.current?.contains(at)) swap(at, next); else next();
    }, 0);
    return () => window.clearTimeout(id); });
  const start = () => { tapFeedback("select"); setAnnouncement(includeReady ? "Get ready." : "Work started.");
    persist(makePhase(includeReady ? "ready" : "work", 1, { totalRounds, workSeconds, restSeconds }, Date.now())); };
  const togglePause = () => {
    if (!state) return; tapFeedback("light");
    const ms = Math.max(1, state.pausedLeftSeconds ?? state.phaseSeconds) * 1000;
    persist(paused ? { ...state, endsAt: new Date(Date.now() + ms).toISOString(), pausedLeftSeconds: undefined }
      : { ...state, pausedLeftSeconds: Math.max(1, left) });
  };
  const press = ({ currentTarget }: MouseEvent, run: () => void) => swap(currentTarget, run);
  const progress = state && state.phaseSeconds > 0 ? Math.max(0, Math.min(1, left / state.phaseSeconds)) : 0;
  const label = state ? (holdOnly && state.phase === "work" ? "HOLD" : PHASE_LABEL[state.phase]) : "READY";
  return <CardFrame size="sm" tone="ink">
    <p role="status" className="sr-only">{announcement}</p>
    <div className="train-rest-ring-row">
      <TimerRing progress={progress}><span className="train-mono-meta">{label}</span>
        <p role="timer" aria-label="Interval time left" className="numeral m-0 text-numeral-md">
          {clockText(state ? left : workSeconds)}</p>
        <span className="text-tiny text-muted">{state ? `Round ${state.round} of ${state.totalRounds}` : `${totalRounds} rounds`}</span>
      </TimerRing>
      <div ref={controls} className="flex min-w-0 flex-1 flex-col gap-2">
        <Aside>{holdOnly ? `${workSeconds} s hold · ${restSeconds} s transition` : `${workSeconds} s work · ${restSeconds} s rest`}</Aside>
        <BtnRow>{!state ? <Button ref={starter} variant="primary" size="sm" onClick={start}>
          {includeReady ? "Start (5 s ready)" : "Start interval"}</Button> : <>
          <Button variant="secondary" size="sm" onClick={togglePause}>{paused ? "Resume timer" : "Pause timer"}</Button>
          <Button variant="secondary" size="sm" onClick={(e) => press(e, () => advance(state, Date.now()))}>Next phase</Button>
          <Button variant="ghost" size="sm" onClick={(e) => press(e, () => {
            tapFeedback("light"); setAnnouncement("Interval timer cleared."); persist(null); })}>Reset</Button>
        </>}</BtnRow></div></div></CardFrame>;
}
