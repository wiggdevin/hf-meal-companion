"use client";

import { useEffect, useState } from "react";
import Thinking from "@/components/ui/Thinking";
import type { TimingStep } from "@/lib/timing";

export const WORKING_DELAY_MS = 2000;
export const WORKING_COPY: Partial<Record<TimingStep, string>> & Record<string, string> = {
  decode: "Reading the code…", lookup: "Looking it up…", sign: "Getting ready…", upload: "Sending it…",
  propose: "Finding matches…", model: "Finding matches…", ground: "Finding matches…", commit: "Saving…",
  "card-visible": "Saving…", sent: "Thinking…", "first-text": "Thinking…", "reply-done": "Thinking…", "action-applied": "Applying…",
};
const THINKING_STEPS = new Set<string>(["upload", "propose", "model", "ground", "sent", "first-text", "reply-done", "action-applied"]);
const BY_METHOD: Record<string, Record<string, string>> = {
  upload: { label: "Reading the label…", photo: "Looking at the plate…", voice: "Listening…" },
};

export const isThinkingStep = (step: TimingStep | string) => THINKING_STEPS.has(step);
export const workingCopy = (step: TimingStep | string, method?: string) =>
  (method !== undefined ? BY_METHOD[step]?.[method] : undefined) ?? WORKING_COPY[step] ?? "Working…";

export const WorkingLineView = ({ text, thinking = false }: { text: string; thinking?: boolean }) =>
  thinking ? <Thinking label={text} /> : <p role="status" aria-live="polite" className="text-caption text-muted">{text}</p>;

export function workingLineController(onChange: (shown: boolean) => void, delayMs: number = WORKING_DELAY_MS) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let shown = false;
  const set = (next: boolean) => { if (next !== shown) { shown = next; onChange(shown); } };
  const clear = () => { if (timer !== null) { clearTimeout(timer); timer = null; } };
  return {
    start() { clear(); set(false); timer = setTimeout(() => { timer = null; set(true); }, delayMs); },
    stop() { clear(); set(false); },
  };
}

export default function WorkingLine({ active, step, method, delayMs = WORKING_DELAY_MS }: {
  active: boolean; step: TimingStep | string; method?: string; delayMs?: number;
}) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const line = workingLineController(setShown, delayMs);
    if (active) line.start(); else line.stop();
    return () => line.stop();
  }, [active, step, delayMs]);
  return shown ? <WorkingLineView text={workingCopy(step, method)} thinking={isThinkingStep(step)} /> : null;
}
