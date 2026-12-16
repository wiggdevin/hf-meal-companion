"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import CompanionFace from "@/components/dash/DashFace";
import { Icon } from "@/components/jados/Kit";
import { dismissSheet, pullSheet, tapFeedback } from "@/components/jados/phone-motion";
import Button from "@/components/ui/Button";
import Notice from "@/components/ui/Notice";
import { currentAccountOrNull, type AccountHandle } from "@/lib/device/account";
import { todayIso } from "@/lib/settings/date";
import { parseSchedule, storedSchedule, type ScheduleCount } from "@/lib/training/schedule";
import { readProgram, type Equipment } from "@/lib/training/strength-program";
import {
  buildProgram, contextChecklist, prefillAnswers, setProgramDayCount, toggleProgramWeekday,
  type BuilderAnswers, type BuilderContext, type ProgramDayDoc, type ProgramDoc,
} from "@/lib/training/program-builder";
import {
  commitProgram, readActiveProgram, undoProgramCommit,
  type ProgramUndoReceipt,
} from "@/lib/training/program-client";
import ProgramBuilderSteps from "./ProgramBuilderSteps";
import ProgramReview from "./ProgramReview";

export interface ProgramBuilderProps {
  variant: "sheet" | "inline";
  source?: { title?: string };
  onDone?: () => void;
  onClose?: () => void;
  /** Optional account handle override (falls back to currentAccountOrNull). */
  h?: AccountHandle | null;
  /** Optional 28-day session count for experience prefill. */
  sessionsLast28Days?: number;
  /** Optional Apple Health connection status for the transparent "Using:" checklist. */
  healthConnected?: boolean;
  /** Optional handler to launch the first day directly from the Result card. */
  onStartDay?: (day: ProgramDayDoc, equipment: Equipment) => void;
}

type Phase = 1 | 2 | 3 | "review" | "result";

function stateCopyFor(phase: Phase, hasSource: boolean, committing: boolean): {
  expression: "look" | "think" | "act" | "done";
  title: string;
} {
  if (committing) return { expression: "think", title: "Fitting your week…" };
  if (phase === "result") return { expression: "done", title: "Added to your week" };
  if (phase === "review") return { expression: "act", title: "Review with Dash" };
  if (phase === 1 && hasSource) return { expression: "look", title: "Looking at this" };
  return { expression: "think", title: "Reading your selection" };
}

/**
 * 3-step AI Program Builder (Blueprint §2.5), shared across `/train` (sheet), Coach chat (inline),
 * and AskDash post handoffs. Deterministic generation — zero writes before "Add to my week".
 */
export default function ProgramBuilder({
  variant,
  source,
  onDone,
  onClose,
  h: handleProp,
  sessionsLast28Days = 0,
  healthConnected = false,
  onStartDay,
}: ProgramBuilderProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const account = handleProp ?? currentAccountOrNull();

  const context: BuilderContext = useMemo(() => ({
    today: todayIso(),
    sessionsLast28Days,
    activeProgram: account ? readActiveProgram(account) : null,
    legacyStrength: account ? readProgram(account) : null,
    schedule: parseSchedule(storedSchedule()),
    healthConnected,
  }), [account, sessionsLast28Days, healthConnected]);

  const checklist = useMemo(() => contextChecklist(context), [context]);

  const [answers, setAnswers] = useState<BuilderAnswers>(() =>
    prefillAnswers(context, source?.title),
  );
  const [phase, setPhase] = useState<Phase>(1);
  const [draftDoc, setDraftDoc] = useState<ProgramDoc | null>(null);
  const [committing, setCommitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<ProgramUndoReceipt | null>(null);
  const [undoMessage, setUndoMessage] = useState<string | null>(null);

  useEffect(() => {
    if (variant !== "sheet") return;
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) {
      try { dialog.showModal(); } catch { /* jsdom fallback */ }
    }
  }, [variant]);

  const stateMeta = stateCopyFor(phase, Boolean(source?.title), committing);

  function updateAnswers(patch: Partial<BuilderAnswers>) {
    setAnswers((prev) => ({ ...prev, ...patch }));
  }

  function advanceFromStep() {
    tapFeedback("select");
    if (phase === 1) { setPhase(2); return; }
    if (phase === 2) { setPhase(3); return; }
    if (phase === 3) {
      setDraftDoc(buildProgram(answers, { today: context.today }));
      setErrorMessage(null);
      setPhase("review");
    }
  }

  function goBack() {
    if (phase === 2) setPhase(1);
    else if (phase === 3) setPhase(2);
    else if (phase === "review") setPhase(3);
  }

  function handleChangeDays(count: ScheduleCount) {
    setAnswers((prev) => ({ ...prev, days: count }));
    setDraftDoc((prev) => (prev ? setProgramDayCount(prev, count) : prev));
  }

  function handleToggleWeekday(weekday: number) {
    setDraftDoc((prev) => (prev ? toggleProgramWeekday(prev, weekday) : prev));
  }

  async function handleCommit() {
    if (!draftDoc) return;
    const owner = handleProp ?? currentAccountOrNull();
    if (!owner) {
      setErrorMessage("Sign in to add a program to your week.");
      return;
    }
    setCommitting(true);
    setErrorMessage(null);
    setUndoMessage(null);
    tapFeedback("select");
    const result = await commitProgram(owner, draftDoc);
    setCommitting(false);
    if (result.state === "committed") {
      setReceipt(result.receipt);
      setPhase("result");
      onDone?.();
      return;
    }
    setErrorMessage(result.message);
  }

  async function handleUndo() {
    const owner = handleProp ?? currentAccountOrNull();
    if (!owner || !receipt) return;
    const res = await undoProgramCommit(owner, receipt);
    setUndoMessage(res.message);
    setReceipt(null);
    setPhase("review");
  }

  const firstLiftDay = draftDoc?.days.find((d) => d.kind === "lift") ?? draftDoc?.days[0];

  const body = (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <CompanionFace state={stateMeta.expression} size={32} />
          <div className="flex flex-col">
            <span className="train-mono-overline">DASH · PROGRAM BUILDER</span>
            <h2 id={titleId} className="m-0 text-body-md font-semibold text-charcoal">
              {stateMeta.title}
            </h2>
          </div>
        </div>
        {onClose && variant === "inline" && (
          <button type="button" aria-label="Close" className="min-h-11 min-w-11 inline-flex items-center justify-center rounded-full" onClick={onClose}>
            <Icon name="x" size={18} />
          </button>
        )}
      </div>

      {source?.title && (
        <div className="flex items-center gap-2">
          <span className="glass-pill glass-pill-compact">
            {`Viewing · ${source.title}`}
          </span>
        </div>
      )}

      {undoMessage && <Notice tone="info" title={undoMessage} />}

      {(phase === 1 || phase === 2 || phase === 3) && (
        <ProgramBuilderSteps
          step={phase}
          answers={answers}
          checklist={checklist}
          onChange={updateAnswers}
          onNext={advanceFromStep}
          onBack={goBack}
        />
      )}

      {phase === "review" && draftDoc && (
        <ProgramReview
          doc={draftDoc}
          checklist={checklist}
          committing={committing}
          errorMessage={errorMessage}
          onChangeDays={handleChangeDays}
          onToggleWeekday={handleToggleWeekday}
          onCommit={() => { void handleCommit(); }}
          onBack={goBack}
        />
      )}

      {phase === "result" && draftDoc && (
        <div className="flex flex-col gap-3">
          <p role="status" className="train-success-overline m-0">
            {`✓ Weekly program · ${draftDoc.schedule.count} days × ${draftDoc.weeks} weeks`}
          </p>
          <p className="m-0 text-body text-charcoal">
            {`${draftDoc.name} is active on this device and your training days are saved to Routines.`}
          </p>
          <div className="flex flex-wrap gap-2">
            {source?.title ? (
              <Button variant="primary" size="lg" onClick={onClose}>
                Back to post
              </Button>
            ) : firstLiftDay && onStartDay ? (
              <Button
                variant="primary"
                size="lg"
                onClick={() => {
                  onStartDay(firstLiftDay, draftDoc.equipment);
                  onClose?.();
                }}
              >
                {`Start ${firstLiftDay.name}`}
              </Button>
            ) : (
              onClose && (
                <Button variant="primary" size="lg" onClick={onClose}>
                  Done
                </Button>
              )
            )}
            <Button variant="secondary" onClick={() => { void handleUndo(); }}>
              Undo change
            </Button>
          </div>
        </div>
      )}
    </div>
  );

  if (variant === "sheet") {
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
        <div className="sheet train-sheet" data-program-builder-variant="sheet">
          <div className="sheetTitle" data-pull-handle="" onPointerDown={pullSheet}>
            <span>Build a program</span>
            <button type="button" aria-label="Close" className="min-h-11 min-w-11" onClick={onClose}>
              <Icon name="x" />
            </button>
          </div>
          {body}
        </div>
      </dialog>
    );
  }

  return (
    <section
      aria-label="Build a training program"
      data-program-builder-variant="inline"
      className="surface train-builder-inline flex flex-col gap-3 p-4"
    >
      {body}
    </section>
  );
}
