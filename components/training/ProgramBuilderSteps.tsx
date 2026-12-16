"use client";

import Button from "@/components/ui/Button";
import type { ScheduleCount } from "@/lib/training/schedule";
import type { Equipment } from "@/lib/training/strength-program";
import type { BuilderAnswers, SessionLengthMinutes } from "@/lib/training/program-builder";
import type { ProgramGoal, ProgramLevel } from "@/lib/training/program-library";

const GOAL_TILES: readonly { value: ProgramGoal; title: string; subtitle: string }[] = [
  { value: "strength", title: "Get stronger", subtitle: "Full-body squat, push, hinge & pull" },
  { value: "muscle", title: "Build muscle", subtitle: "Upper / Lower split with steady volume" },
  { value: "hybrid", title: "Run + lift", subtitle: "Two strength lifts paired with runs" },
  { value: "mobility", title: "Move better", subtitle: "Calm floor mobility & recovery flows" },
  { value: "express", title: "Short on time", subtitle: "25-min timed work / rest circuits" },
];

const LEVEL_TILES: readonly { value: ProgramLevel; title: string; subtitle: string }[] = [
  { value: "new", title: "New to it", subtitle: "Lighter start, room to learn form" },
  { value: "some", title: "Some experience", subtitle: "Steady progression over 4 weeks" },
  { value: "regular", title: "Training regularly", subtitle: "Higher volume and movement variety" },
];

const DAY_COUNTS: readonly ScheduleCount[] = [2, 3, 4];
const EQUIPMENT_OPTS: readonly { value: Equipment; label: string }[] = [
  { value: "dumbbells", label: "Dumbbells" },
  { value: "bodyweight", label: "Bodyweight" },
];
const LENGTH_OPTS: readonly SessionLengthMinutes[] = [25, 35, 45];

export type ProgramBuilderStepsProps = {
  step: 1 | 2 | 3;
  answers: BuilderAnswers;
  checklist: readonly string[];
  onChange: (patch: Partial<BuilderAnswers>) => void;
  onNext: () => void;
  onBack: () => void;
};

export default function ProgramBuilderSteps({
  step,
  answers,
  checklist,
  onChange,
  onNext,
  onBack,
}: ProgramBuilderStepsProps) {
  const showEquipment = answers.goal !== "mobility";

  return (
    <div className="flex flex-col gap-4">
      <div className="step-bar" role="progressbar" aria-label="Survey progress" aria-valuemin={1} aria-valuemax={3} aria-valuenow={step}>
        {([1, 2, 3] as const).map((n) => (
          <span key={n} data-state={n < step ? "done" : n === step ? "active" : "idle"} />
        ))}
      </div>

      {checklist.length > 0 && (
        <p className="train-using-line m-0">
          {`Using: ${checklist.join(" · ")}`}
        </p>
      )}

      {step === 1 && (
        <div className="flex flex-col gap-3">
          <h3 className="m-0 text-title font-semibold text-charcoal">What are you into?</h3>
          <div className="tile-grid" role="group" aria-label="What are you into?">
            {GOAL_TILES.map((tile) => (
              <button
                key={tile.value}
                type="button"
                aria-pressed={answers.goal === tile.value}
                onClick={() => {
                  onChange({
                    goal: tile.value,
                    ...(tile.value === "mobility" ? { equipment: "bodyweight", lengthMinutes: 25 } : {}),
                    ...(tile.value === "express" ? { lengthMinutes: 25 } : {}),
                  });
                }}
              >
                <span className="text-body-md font-semibold">{tile.title}</span>
                <span className="text-caption opacity-80">{tile.subtitle}</span>
              </button>
            ))}
          </div>
          <Button variant="primary" size="lg" block onClick={onNext}>
            Continue
          </Button>
        </div>
      )}

      {step === 2 && (
        <div className="flex flex-col gap-3">
          <h3 className="m-0 text-title font-semibold text-charcoal">Where are you at?</h3>
          <div className="tile-grid" role="group" aria-label="Where are you at?">
            {LEVEL_TILES.map((tile) => (
              <button
                key={tile.value}
                type="button"
                aria-pressed={answers.level === tile.value}
                onClick={() => onChange({ level: tile.value })}
              >
                <span className="text-body-md font-semibold">{tile.title}</span>
                <span className="text-caption opacity-80">{tile.subtitle}</span>
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            <Button variant="tertiary" onClick={onBack}>Back</Button>
            <Button variant="primary" size="lg" block onClick={onNext}>Continue</Button>
          </div>
        </div>
      )}

      {step === 3 && (
        <div className="flex flex-col gap-4">
          <h3 className="m-0 text-title font-semibold text-charcoal">Your week</h3>

          <div className="flex flex-col gap-2">
            <span className="text-caption font-semibold text-muted">Days per week</span>
            <div className="train-pill-group" role="group" aria-label="Days per week">
              {DAY_COUNTS.map((n) => (
                <button
                  key={n}
                  type="button"
                  className="train-day-chip min-h-11"
                  aria-pressed={answers.days === n}
                  onClick={() => onChange({ days: n })}
                >
                  {`${n} days`}
                </button>
              ))}
            </div>
          </div>

          {showEquipment && (
            <div className="flex flex-col gap-2">
              <span className="text-caption font-semibold text-muted">Equipment</span>
              <div className="train-pill-group" role="group" aria-label="Equipment">
                {EQUIPMENT_OPTS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    className="train-day-chip min-h-11"
                    aria-pressed={answers.equipment === opt.value}
                    onClick={() => onChange({ equipment: opt.value })}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-col gap-2">
            <span className="text-caption font-semibold text-muted">Session length</span>
            <div className="train-pill-group" role="group" aria-label="Session length">
              {LENGTH_OPTS.map((mins) => (
                <button
                  key={mins}
                  type="button"
                  className="train-day-chip min-h-11"
                  aria-pressed={answers.lengthMinutes === mins}
                  onClick={() => onChange({ lengthMinutes: mins })}
                >
                  {`${mins} min`}
                </button>
              ))}
            </div>
          </div>

          <div className="flex gap-2">
            <Button variant="tertiary" onClick={onBack}>Back</Button>
            <Button variant="primary" size="lg" block onClick={onNext}>Review plan</Button>
          </div>
        </div>
      )}
    </div>
  );
}
