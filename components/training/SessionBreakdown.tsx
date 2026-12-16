"use client";

import CardFrame from "@/components/ui/CardFrame";
import Disclosure from "@/components/ui/Disclosure";
import { movementGuideFor } from "@/lib/training/movement-guide";
import type { ProgramDayDoc } from "@/lib/training/program-builder";
import { guideSummary } from "@/lib/training/program-library";
import MovementArt from "./MovementArt";

export type SessionBreakdownProps = {
  day: ProgramDayDoc;
};

/**
 * Runna/Withings-style breakdown of today's scheduled session (Blueprint §2.2):
 * "What you need" equipment strip + 64 px movement art rows, Program guide ranges, and a 3-cue
 * "How to" disclosure per exercise.
 */
export default function SessionBreakdown({ day }: SessionBreakdownProps) {
  const guideText = guideSummary(day.guide);
  const equipmentItems = [...new Set(day.exercises.map((ex) => movementGuideFor(ex).equipmentLabel))];

  return (
    <CardFrame
      as="section"
      title={`Today's session · ${day.name}`}
      meta="Program guide"
    >
      <div className="flex flex-col gap-1.5">
        <span className="train-mono-overline">What you need</span>
        <div className="train-equip-strip">
          {equipmentItems.map((item) => (
            <span key={item} className="train-equip-tag">{item}</span>
          ))}
        </div>
      </div>

      <ol className="m-0 flex list-none flex-col divide-y divide-hairline p-0">
        {day.exercises.map((exercise) => {
          const info = movementGuideFor(exercise);
          const sideSuffix = info.side === "each" ? " · each side" : "";
          return (
            <li key={exercise} className="train-breakdown-row">
              <div className="flex items-center gap-3">
                <span className="train-breakdown-thumb">
                  <MovementArt exercise={exercise} size="md" />
                </span>
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <strong className="break-words text-body font-semibold text-charcoal">{exercise}</strong>
                  <span className="text-caption text-muted">{`${guideText}${sideSuffix}`}</span>
                  <span className="text-tiny text-muted">{info.equipmentLabel}</span>
                </div>
              </div>
              <Disclosure variant="row" size="sm" title={`How to · ${exercise}`}>
                <ol className="m-0 flex list-decimal flex-col gap-1 pl-5 text-caption text-charcoal">
                  {info.cues.map((cue) => (
                    <li key={cue}>{cue}</li>
                  ))}
                </ol>
              </Disclosure>
            </li>
          );
        })}
      </ol>
    </CardFrame>
  );
}
