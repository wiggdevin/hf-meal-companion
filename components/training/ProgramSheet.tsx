"use client";

import { useEffect, useId, useRef, useState } from "react";
import Button from "@/components/ui/Button";
import Disclosure from "@/components/ui/Disclosure";
import Notice from "@/components/ui/Notice";
import { Icon } from "@/components/jados/Kit";
import Training from "@/components/jados/Training";
import { dismissSheet, pullSheet, tapFeedback } from "@/components/jados/phone-motion";
import type { AccountHandle } from "@/lib/device/account";
import { todayIso } from "@/lib/settings/date";
import type { ScheduleCount } from "@/lib/training/schedule";
import type { Equipment } from "@/lib/training/strength-program";
import {
  buildProgramFromTemplate, setProgramDayCount, toggleProgramWeekday,
  WEEKDAY_LABELS, WEEKDAY_SHORT,
  type ProgramDayDoc, type ProgramDoc,
} from "@/lib/training/program-builder";
import {
  commitProgram, undoProgramCommit,
  type ProgramUndoReceipt,
} from "@/lib/training/program-client";
import { guideSummary, type ProgramTemplate } from "@/lib/training/program-library";
import MovementArt from "./MovementArt";

export type ProgramSheetProps = {
  h: AccountHandle;
  template: ProgramTemplate;
  onClose: () => void;
  onCommitted?: (doc: ProgramDoc) => void;
  onStartDay?: (day: ProgramDayDoc, equipment: Equipment) => void;
};

export default function ProgramSheet({
  h,
  template,
  onClose,
  onCommitted,
  onStartDay,
}: ProgramSheetProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [equipment, setEquipment] = useState<Equipment>(template.defaultEquipment);
  const [doc, setDoc] = useState<ProgramDoc>(() =>
    buildProgramFromTemplate(template.id, { today: todayIso(), equipment: template.defaultEquipment }),
  );
  const [phase, setPhase] = useState<"overview" | "committing" | "partial" | "committed">("overview");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<ProgramUndoReceipt | null>(null);
  const [undoNotice, setUndoNotice] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) {
      try { dialog.showModal(); } catch { /* jsdom fallback */ }
    }
  }, []);

  function changeEquipment(next: Equipment) {
    setEquipment(next);
    setDoc(buildProgramFromTemplate(template.id, {
      today: doc.schedule.start,
      equipment: next,
      days: doc.schedule.count,
    }));
  }

  function changeDays(nextCount: ScheduleCount) {
    setDoc((prev) => setProgramDayCount(prev, nextCount));
  }

  async function handleCommit() {
    setPhase("committing");
    setErrorMessage(null);
    setUndoNotice(null);
    tapFeedback("select");
    const result = await commitProgram(h, doc);
    if (result.state === "committed") {
      setReceipt(result.receipt);
      setPhase("committed");
      onCommitted?.(result.doc);
      return;
    }
    setErrorMessage(result.message);
    setPhase("partial");
  }

  async function handleUndo() {
    if (!receipt) return;
    const res = await undoProgramCommit(h, receipt);
    setUndoNotice(res.message);
    setReceipt(null);
    setPhase("overview");
  }

  const firstLiftDay = doc.days.find((d) => d.kind === "lift") ?? doc.days[0];

  return (
    <dialog
      ref={dialogRef}
      open
      className="pass-sheet"
      aria-modal="true"
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(e) => { if (e.target === dialogRef.current) dismissSheet(dialogRef.current); }}
    >
      <div className="sheet train-sheet">
        <div className="sheetTitle" data-pull-handle="" onPointerDown={pullSheet}>
          <span id={titleId}>{template.name}</span>
          <button type="button" aria-label="Close" className="min-h-11 min-w-11" onClick={onClose}>
            <Icon name="x" />
          </button>
        </div>

        <div className="train-sheet-hero">
          <div className="train-sheet-art">
            <MovementArt exercise={template.coverExercise} size="lg" decorative />
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <p className="train-mono-overline m-0">
              {`${template.weeks} WEEKS · ${doc.schedule.count} DAYS · ${template.minutesRange}`}
            </p>
            <p className="m-0 text-body text-charcoal">{template.overview}</p>
            <p className="m-0 text-caption text-muted">{doc.progressionNote}</p>
          </div>
        </div>

        {undoNotice && <Notice tone="info" title={undoNotice} />}

        {phase !== "committed" && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="train-pill-group" role="group" aria-label="Days per week">
                {template.allowedDays.map((n) => (
                  <button
                    key={n}
                    type="button"
                    className="train-day-chip min-h-11"
                    aria-pressed={doc.schedule.count === n}
                    onClick={() => changeDays(n)}
                  >
                    {`${n} days`}
                  </button>
                ))}
              </div>

              {template.equipment.length > 1 && (
                <div className="train-pill-group" role="group" aria-label="Equipment">
                  {template.equipment.map((eq) => (
                    <button
                      key={eq}
                      type="button"
                      className="train-day-chip min-h-11"
                      aria-pressed={equipment === eq}
                      onClick={() => changeEquipment(eq)}
                    >
                      {eq === "dumbbells" ? "Dumbbells" : "Bodyweight"}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="train-week-strip" role="group" aria-label="Training days in the week">
              {WEEKDAY_LABELS.map((letter, idx) => {
                const active = doc.schedule.weekdays.includes(idx);
                return (
                  <button
                    key={idx}
                    type="button"
                    className="train-weekday-pill min-h-11"
                    aria-label={`${WEEKDAY_SHORT[idx]} ${active ? "scheduled" : "rest day"}`}
                    aria-pressed={active}
                    onClick={() => setDoc((prev) => toggleProgramWeekday(prev, idx))}
                  >
                    {letter}
                  </button>
                );
              })}
            </div>

            <ol className="m-0 flex list-none flex-col gap-3 p-0">
              {doc.days.map((day) => (
                <li key={day.name} className="train-day-card">
                  <div className="flex items-baseline justify-between gap-2">
                    <strong className="text-body font-semibold text-charcoal">
                      {`${WEEKDAY_SHORT[day.weekday]} · ${day.name}`}
                    </strong>
                    <span className="train-mono-meta">{guideSummary(day.guide)}</span>
                  </div>
                  <p className="m-0 text-caption text-muted">{day.exercises.join(" · ")}</p>
                </li>
              ))}
            </ol>

            <p className="m-0 text-caption text-muted">
              Program guide figures are starting ranges only — never locked targets.
            </p>

            {phase === "partial" && errorMessage && (
              <Notice tone="error" title={errorMessage}>
                Retrying reuses the same routine IDs so nothing duplicates.
              </Notice>
            )}

            <Button
              variant="primary"
              size="lg"
              block
              status={phase === "committing" ? "pending" : "idle"}
              onClick={() => { void handleCommit(); }}
            >
              {phase === "partial" ? "Retry adding program" : "Start this program"}
            </Button>

            <Disclosure variant="row" size="sm" title="Edit schedule" divider>
              <Training />
            </Disclosure>
          </>
        )}

        {phase === "committed" && (
          <div className="flex flex-col gap-3">
            <p role="status" className="train-success-overline m-0">
              {`✓ Weekly program · ${doc.schedule.count} days × ${doc.weeks} weeks`}
            </p>
            <p className="m-0 text-body text-charcoal">
              Added to your week. Routines are saved to your account and today&apos;s session is ready on Train.
            </p>
            <div className="flex flex-wrap gap-2">
              {firstLiftDay && onStartDay && (
                <Button
                  variant="primary"
                  size="lg"
                  onClick={() => {
                    onStartDay(firstLiftDay, doc.equipment);
                    onClose();
                  }}
                >
                  {`Start ${firstLiftDay.name}`}
                </Button>
              )}
              <Button variant="secondary" onClick={() => { void handleUndo(); }}>
                Undo change
              </Button>
              <Button variant="ghost" onClick={onClose}>
                Done
              </Button>
            </div>
          </div>
        )}
      </div>
    </dialog>
  );
}
