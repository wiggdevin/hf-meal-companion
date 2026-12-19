"use client";

import { useCallback, useEffect, useMemo, useRef } from "react";
import { flushOnboardingEvents, queueOnboardingEvent } from "@/lib/profile/onboarding-events-client";
import { ONBOARDING_EVENT_QUESTIONS, type OnboardingEventQuestion, type OnboardingEventStep } from "@/lib/profile/onboarding-events";

const STEP_FOR_BEAT: Record<string, OnboardingEventStep> = {
  opener: "intro", facts: "facts", week: "facts", pace: "facts", day: "facts",
  safety: "allergy", foods: "foods", reward: "reward", minor: "done",
};
export const stepForBeat = (beat: string): OnboardingEventStep | null => STEP_FOR_BEAT[beat] ?? null;
export const questionFor = (beat: string, askingField: string | null): OnboardingEventQuestion | null => {
  const c = beat === "week" ? "activity" : beat === "facts" ? askingField : null;
  return c && (ONBOARDING_EVENT_QUESTIONS as readonly string[]).includes(c) ? c as OnboardingEventQuestion : null;
};

/** Tracks onboarding step and question timing only (closed enums, never answer content). */
export function useOnboardingTelemetry(beat: string, askingField: string | null, now: () => number = Date.now) {
  const step = useRef<{ id: OnboardingEventStep; since: number } | null>(null);
  const question = useRef<{ id: OnboardingEventQuestion; since: number } | null>(null);
  const ended = useRef(false);
  const clock = useRef(now);
  useEffect(() => { clock.current = now; }, [now]);

  const leaveQuestion = useCallback(() => {
    if (!question.current) return;
    queueOnboardingEvent({ kind: "question_left", question: question.current.id, durationMs: Math.max(0, clock.current() - question.current.since) });
    question.current = null;
  }, []);
  const leaveStep = useCallback((kind: "step_left" | "step_abandoned") => {
    leaveQuestion();
    if (!step.current) return;
    queueOnboardingEvent({ kind, step: step.current.id, durationMs: Math.max(0, clock.current() - step.current.since) });
    step.current = null;
  }, [leaveQuestion]);

  useEffect(() => {
    ended.current = false;
    const abandon = () => { if (!ended.current) { ended.current = true; leaveStep("step_abandoned"); void flushOnboardingEvents(); } };
    window.addEventListener("pagehide", abandon);
    return () => { window.removeEventListener("pagehide", abandon); abandon(); };
  }, [leaveStep]);

  const nextStep = stepForBeat(beat);
  const nextQuestion = questionFor(beat, askingField);
  useEffect(() => {
    if (ended.current) return;
    if (step.current?.id !== nextStep) {
      leaveStep("step_left");
      if (nextStep) { queueOnboardingEvent({ kind: "step_entered", step: nextStep }); step.current = { id: nextStep, since: clock.current() }; }
      void flushOnboardingEvents();
    }
    if (question.current?.id !== nextQuestion) {
      leaveQuestion();
      if (nextQuestion) { queueOnboardingEvent({ kind: "question_entered", question: nextQuestion }); question.current = { id: nextQuestion, since: clock.current() }; }
    }
  }, [nextStep, nextQuestion, leaveStep, leaveQuestion]);

  const finish = useCallback(async () => {
    if (!ended.current) { ended.current = true; leaveStep("step_left"); queueOnboardingEvent({ kind: "step_entered", step: "done" }); }
    await flushOnboardingEvents();
  }, [leaveStep]);
  return useMemo(() => ({ finish }), [finish]);
}
