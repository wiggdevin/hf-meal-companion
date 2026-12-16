"use client";

import type { Ref } from "react";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import { todayIso } from "@/lib/settings/date";
import type { Equipment } from "@/lib/training/strength-program";
import type { ProgramDayDoc, ProgramDoc } from "@/lib/training/program-builder";
import { activeProgramProgress } from "@/lib/training/program-client";
import MovementArt from "./MovementArt";
import RideHint from "./RideHint";
import type { DistanceKind, Refusal } from "./store";

export type TrainHeroProps = {
  program: ProgramDoc | null;
  plannedScheduleName: string | null;
  logRun: Ref<HTMLButtonElement>;
  logRide: Ref<HTMLButtonElement>;
  refusal: Refusal;
  onStartProgramDay: (day: ProgramDayDoc, equipment: Equipment) => void;
  onStartPlanned: (name: string) => void;
  onStartLift: () => void;
  onStartRide: () => void;
  onLog: (kind: DistanceKind) => void;
  onPickProgram: () => void;
  onOpenBuilder: () => void;
};

/**
 * Top `/train` hero (Blueprint §2.2): full-bleed `.media-card` showing the active program's next
 * day or Pick/Build CTAs, paired with the one-tap quick-start controls so plain lifts, rides, and
 * logged runs stay one tap away.
 */
export default function TrainHero({
  program,
  plannedScheduleName,
  logRun,
  logRide,
  refusal,
  onStartProgramDay,
  onStartPlanned,
  onStartLift,
  onStartRide,
  onLog,
  onPickProgram,
  onOpenBuilder,
}: TrainHeroProps) {
  const progress = program ? activeProgramProgress(program, todayIso()) : null;
  const equipLabel = program?.equipment === "dumbbells" ? "Dumbbells" : "Bodyweight";
  const heroArtExercise = progress?.todayDay.exercises[0] ?? "Goblet squat";

  return (
    <div className="flex flex-col gap-3">
      <section aria-label="Training program hero" className="media-card train-hero-card">
        <div className="media-card-bg train-hero-bg" aria-hidden="true">
          <MovementArt exercise={heroArtExercise} size="stage" decorative className="train-hero-art-bg" />
        </div>

        <div className="media-card-layer flex items-center justify-between gap-2">
          <span className="glass-pill glass-pill-compact">
            {program && progress
              ? `PROGRAM / WEEK ${progress.week} OF ${program.weeks}`
              : "TRAINING / PROGRAMS"}
          </span>
          {program && (
            <Button variant="ghost" size="sm" onClick={onOpenBuilder}>
              Edit
            </Button>
          )}
        </div>

        <div className="media-card-layer flex flex-col gap-3">
          {program && progress ? (
            <>
              <div className="flex flex-col gap-1">
                <p className="train-mono-meta m-0">{program.name}</p>
                <h2 className="train-hero-title m-0">{progress.todayDay.name}</h2>
              </div>
              <div className="train-hero-stats">
                <span>{`${progress.todayDay.exercises.length} exercises`}</span>
                <span>{`~${progress.todayDay.minutes} min`}</span>
                <span>{equipLabel}</span>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="primary"
                  size="lg"
                  block
                  onClick={() => onStartProgramDay(progress.todayDay, program.equipment)}
                >
                  {`Start ${progress.todayDay.name}`}
                </Button>
              </div>
            </>
          ) : (
            <>
              <div className="flex flex-col gap-1">
                <h2 className="train-hero-title m-0">Pick a program</h2>
                <p className="m-0 text-body opacity-70">
                  Strength, hybrid run + lift, mobility, or 25-min circuits fitted to your week.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="primary" size="lg" onClick={onPickProgram}>
                  Pick a program
                </Button>
                <Button variant="secondary" size="lg" onClick={onOpenBuilder}>
                  Build mine with Dash
                </Button>
              </div>
            </>
          )}
        </div>
      </section>

      <CardFrame
        as="section"
        size="sm"
        title="Train now"
        meta={plannedScheduleName === null ? "No watch needed" : "Today is a day of your training week"}
      >
        {!program && plannedScheduleName !== null && (
          <Button variant="primary" size="lg" block onClick={() => onStartPlanned(plannedScheduleName)}>
            <span className="truncate">{`Start ${plannedScheduleName}`}</span>
          </Button>
        )}
        <div className="flex flex-wrap gap-2">
          <Button variant={!program && plannedScheduleName === null ? "primary" : "secondary"} onClick={onStartLift}>
            Start lift
          </Button>
          <Button variant="secondary" onClick={onStartRide}>
            Start ride
          </Button>
          <Button ref={logRun} variant="secondary" onClick={() => onLog("run")}>
            Log run
          </Button>
          <Button ref={logRide} variant="secondary" onClick={() => onLog("ride")}>
            Log ride
          </Button>
        </div>
        <RideHint />
        {refusal && <p role="alert" className="m-0 text-caption text-alert">{refusal.message}</p>}
      </CardFrame>
    </div>
  );
}
