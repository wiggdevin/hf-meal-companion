"use client";

import { useState } from "react";
import Disclosure from "@/components/ui/Disclosure";
import type { AccountHandle } from "@/lib/device/account";
import { readHowToOpen, rememberHowToOpen } from "@/lib/training/device-prefs";
import { movementGuideFor } from "@/lib/training/movement-guide";
import { guideSummary, type DayGuide } from "@/lib/training/program-library";
import { exerciseKey } from "@/lib/training/shared";
import IntervalTimer from "./IntervalTimer";
import MovementArt from "./MovementArt";

export type LivePlayerExerciseStep = {
  name: string;
  state: "done" | "active" | "idle";
};

export type LivePlayerProps = {
  h: AccountHandle;
  sessionId: string;
  exercise: string;
  setNumber: number;
  guide?: DayGuide;
  steps: readonly LivePlayerExerciseStep[];
  upNext?: string | null;
  onSelectUpNext?: (exercise: string) => void;
};

/**
 * Live workout player stage (Blueprint §2.6): top segmented progress bar, large movement art stage,
 * set pill, optional interval timer, collapsed-by-default "How to" form cues, and Up Next card.
 */
export default function LivePlayer({
  h,
  sessionId,
  exercise,
  setNumber,
  guide,
  steps,
  upNext,
  onSelectUpNext,
}: LivePlayerProps) {
  const key = exerciseKey(exercise);
  const info = movementGuideFor(exercise);
  const [howToOpen, setHowToOpen] = useState<boolean>(() => readHowToOpen(h, key));
  const [lastKey, setLastKey] = useState(key);

  if (lastKey !== key) {
    setLastKey(key);
    setHowToOpen(readHowToOpen(h, key));
  }

  const totalSets = guide?.mode === "lift" ? guide.sets : null;
  const setPillLabel = totalSets
    ? `Set ${setNumber} of ${totalSets} · ${exercise}`
    : `Set ${setNumber} · ${exercise}`;

  const toggleHowTo = (open: boolean) => {
    setHowToOpen(open);
    rememberHowToOpen(h, key, open);
  };

  return (
    <div className="flex flex-col gap-3">
      {steps.length > 0 && (
        <div
          className="step-bar"
          role="progressbar"
          aria-label="Workout progress"
          aria-valuemin={0}
          aria-valuemax={steps.length}
          aria-valuenow={steps.filter((s) => s.state === "done").length}
        >
          {steps.map((s) => (
            <span key={s.name} data-state={s.state} />
          ))}
        </div>
      )}

      <div className="train-player-stage">
        <div className="train-player-pills">
          <span className="glass-pill glass-pill-compact">{setPillLabel}</span>
          {guide && (
            <span className="glass-pill glass-pill-compact">
              {`Program guide · ${guideSummary(guide)}`}
            </span>
          )}
        </div>
        <div className="train-player-art-wrap">
          <MovementArt exercise={exercise} size="stage" />
        </div>
        <div className="train-player-meta">
          <span>{info.equipmentLabel}</span>
          {info.side === "each" && <span>Each side</span>}
        </div>
      </div>

      {guide?.mode === "interval" && guide.workSeconds < 600 && (
        <IntervalTimer
          h={h}
          sessionId={sessionId}
          workSeconds={guide.workSeconds}
          restSeconds={guide.restSeconds}
          totalRounds={guide.rounds}
          holdOnly={guide.holdOnly}
        />
      )}

      <Disclosure
        variant="card"
        size="sm"
        title="How to"
        aside={info.side === "each" ? "Each side" : info.equipmentLabel}
        open={howToOpen}
        onOpenChange={toggleHowTo}
      >
        <ol className="m-0 flex list-decimal flex-col gap-1.5 pl-5 text-caption text-charcoal">
          {info.cues.map((cue) => (
            <li key={cue}>{cue}</li>
          ))}
        </ol>
      </Disclosure>

      {upNext && onSelectUpNext && (
        <button
          type="button"
          className="train-up-next min-h-11"
          aria-label={`Up next: ${upNext}`}
          onClick={() => onSelectUpNext(upNext)}
        >
          <span className="train-up-next-thumb">
            <MovementArt exercise={upNext} size="sm" decorative />
          </span>
          <span className="flex min-w-0 flex-1 flex-col text-left">
            <span className="train-mono-meta">UP NEXT</span>
            <span className="truncate text-body font-semibold text-charcoal">{upNext}</span>
          </span>
          <span className="text-caption text-muted">Jump</span>
        </button>
      )}
    </div>
  );
}
