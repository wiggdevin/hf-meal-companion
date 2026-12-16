"use client";

import Button from "@/components/ui/Button";
import Notice from "@/components/ui/Notice";
import type { ScheduleCount } from "@/lib/training/schedule";
import {
  WEEKDAY_LABELS, WEEKDAY_SHORT,
  type ProgramDoc,
} from "@/lib/training/program-builder";
import { guideSummary, type ProgramLevel } from "@/lib/training/program-library";

const LEVEL_COPY: Record<ProgramLevel, string> = {
  new: "New to it",
  some: "Some experience",
  regular: "Training regularly",
};

export type ProgramReviewProps = {
  doc: ProgramDoc;
  checklist: readonly string[];
  committing: boolean;
  errorMessage: string | null;
  onChangeDays: (count: ScheduleCount) => void;
  onToggleWeekday: (weekday: number) => void;
  onCommit: () => void;
  onBack: () => void;
};

/**
 * Round 3 `demo-plan` Review card: `3×` display numeral, editable 2/3/4 day toggle, M–S weekday
 * pills, per-day breakdown with Program guide ranges, disclaimer copy, and "Add to my week" CTA.
 */
export default function ProgramReview({
  doc,
  checklist,
  committing,
  errorMessage,
  onChangeDays,
  onToggleWeekday,
  onCommit,
  onBack,
}: ProgramReviewProps) {
  const equipLabel = doc.equipment === "dumbbells" ? "Dumbbells" : "Bodyweight";

  return (
    <div className="flex flex-col gap-4">
      <div className="train-review-card">
        <div className="flex items-end justify-between gap-3">
          <div className="flex items-baseline gap-2.5">
            <span className="train-cut-numeral">{`${doc.schedule.count}×`}</span>
            <div className="flex flex-col">
              <strong className="text-body-md font-semibold">{`${doc.minutesPerSession} min per session`}</strong>
              <span className="text-caption opacity-70">
                {`${LEVEL_COPY[doc.level]} · ${equipLabel} · Rest built in`}
              </span>
            </div>
          </div>
          <span className="train-mono-meta">{doc.name}</span>
        </div>

        <div className="train-pill-group" role="group" aria-label="Adjust days per week">
          {([2, 3, 4] as const).map((n) => (
            <button
              key={n}
              type="button"
              className="train-day-chip min-h-11"
              aria-pressed={doc.schedule.count === n}
              onClick={() => onChangeDays(n)}
            >
              {`${n} days`}
            </button>
          ))}
        </div>

        <div className="train-week-strip" role="group" aria-label="Move training days">
          {WEEKDAY_LABELS.map((letter, idx) => {
            const active = doc.schedule.weekdays.includes(idx);
            return (
              <button
                key={idx}
                type="button"
                className="train-weekday-pill min-h-11"
                aria-label={`${WEEKDAY_SHORT[idx]} ${active ? "training day" : "rest day"}`}
                aria-pressed={active}
                onClick={() => onToggleWeekday(idx)}
              >
                {letter}
              </button>
            );
          })}
        </div>

        <ol className="m-0 flex list-none flex-col gap-2 p-0">
          {doc.days.map((day) => {
            const rpePart = day.guide.mode === "lift" ? ` · ${day.guide.rpe}` : "";
            return (
              <li key={day.name} className="train-review-row">
                <div className="flex flex-wrap items-baseline justify-between gap-1">
                  <span className="text-body font-semibold">
                    {`${WEEKDAY_SHORT[day.weekday]} · ${day.focus} · ${equipLabel}${rpePart}`}
                  </span>
                  <span className="train-mono-meta">{guideSummary(day.guide)}</span>
                </div>
                <span className="text-caption opacity-70">
                  {`${day.name}: ${day.exercises.join(", ")}`}
                </span>
              </li>
            );
          })}
        </ol>

        <p className="m-0 text-caption opacity-70">{doc.progressionNote}</p>
      </div>

      {checklist.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-1 p-0 text-caption text-muted" aria-label="What Dash read">
          {checklist.map((item) => (
            <li key={item}>{`✓ ${item}`}</li>
          ))}
        </ul>
      )}

      <p className="m-0 text-caption text-muted">
        I&apos;ll fit this to your week. I can&apos;t promise results: sleep, recovery and time differ.
        Program guide ranges are starting points — nothing is written to a session until you lift.
      </p>

      {errorMessage && (
        <Notice tone="error" title={errorMessage}>
          Your completed days are safe — tap retry to finish saving without duplicates.
        </Notice>
      )}

      <div className="flex flex-wrap gap-2">
        <Button variant="tertiary" onClick={onBack} disabled={committing}>
          Adjust answers
        </Button>
        <Button
          variant="primary"
          size="lg"
          block
          status={committing ? "pending" : "idle"}
          onClick={onCommit}
        >
          {errorMessage ? "Retry adding to my week" : "Add to my week"}
        </Button>
      </div>
    </div>
  );
}
