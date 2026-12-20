"use client";
import { useState } from "react";
import Disclosure from "@/components/ui/Disclosure";
import type { AccountHandle } from "@/lib/device/account";
import { readHowToOpen, rememberHowToOpen } from "@/lib/training/device-prefs";
import { movementGuideFor } from "@/lib/training/movement-guide";
import { guideSummary, type DayGuide } from "@/lib/training/program-library";
import { exerciseKey } from "@/lib/training/shared";
import IntervalTimer from "./IntervalTimer";
import { CuesList, MovementArt, Stack } from "./ui";

export type LivePlayerExerciseStep = { name: string; state: "done" | "active" | "idle" };
export type LivePlayerProps = {
  h: AccountHandle; sessionId: string; exercise: string; setNumber: number;
  guide?: DayGuide; steps: readonly LivePlayerExerciseStep[]; upNext?: string | null; onSelectUpNext?: (ex: string) => void;
};
/** Live workout player stage: progress bar, movement art, guide pill, interval timer, form cues, and Up Next. */
export default function LivePlayer({ h, sessionId, exercise, setNumber, guide, steps, upNext, onSelectUpNext }: LivePlayerProps) {
  const key = exerciseKey(exercise);
  const info = movementGuideFor(exercise);
  const [howToOpen, setHowToOpen] = useState(() => readHowToOpen(h, key));
  const [lastKey, setLastKey] = useState(key);
  if (lastKey !== key) { setLastKey(key); setHowToOpen(readHowToOpen(h, key)); }
  const totalSets = guide?.mode === "lift" ? guide.sets : null;
  return <Stack>
    {steps.length > 0 && <div className="step-bar" role="progressbar" aria-label="Workout progress"
      aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={steps.filter((s) => s.state === "done").length}>
      {steps.map((s) => <span key={s.name} data-state={s.state} />)}</div>}
    <div className="train-player-stage">
      <div className="train-player-pills">
        <span className="glass-pill glass-pill-compact">
          {totalSets ? `Set ${setNumber} of ${totalSets} · ${exercise}` : `Set ${setNumber} · ${exercise}`}</span>
        {guide && <span className="glass-pill glass-pill-compact">{`Program guide · ${guideSummary(guide)}`}</span>}</div>
      <div className="train-player-art-wrap"><MovementArt exercise={exercise} size="stage" /></div>
      <div className="train-player-meta"><span>{info.equipmentLabel}</span>{info.side === "each" && <span>Each side</span>}</div></div>
    {guide?.mode === "interval" && guide.workSeconds < 600 && <IntervalTimer h={h} sessionId={sessionId}
      workSeconds={guide.workSeconds} restSeconds={guide.restSeconds} totalRounds={guide.rounds} holdOnly={guide.holdOnly} />}
    <Disclosure variant="card" size="sm" title="How to" aside={info.side === "each" ? "Each side" : info.equipmentLabel}
      open={howToOpen} onOpenChange={(o) => { setHowToOpen(o); rememberHowToOpen(h, key, o); }}>
      <CuesList cues={info.cues} className="gap-1.5" /></Disclosure>
    {upNext && onSelectUpNext && <button type="button" className="train-up-next min-h-11"
      aria-label={`Up next: ${upNext}`} onClick={() => onSelectUpNext(upNext)}>
      <span className="train-up-next-thumb"><MovementArt exercise={upNext} size="sm" decorative /></span>
      <span className="flex min-w-0 flex-1 flex-col text-left"><span className="train-mono-meta">UP NEXT</span>
        <span className="truncate text-body font-semibold text-charcoal">{upNext}</span></span>
      <span className="text-caption text-muted">Jump</span></button>}
  </Stack>;
}
