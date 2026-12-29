"use client";

import { flagWords } from "@/lib/policy/reason-words";
import { useRef, useState } from "react";
import CorrectPortion, { type CorrectionMessage } from "@/components/CorrectPortion";
import Sheet from "@/components/Sheet";
import { MacroFigure, MacroLine } from "@/components/nutrition/MacroText";
import ActionFeedbackToast, { useActionFeedback } from "@/components/ui/ActionFeedback";
import Button from "@/components/ui/Button";
import type { CorrectionOutcome } from "@/lib/log/correct-portion";
import { amountLabel } from "@/lib/log/mass";
import { canonicalNote } from "@/lib/log/note-text";
import { useEntryPhoto } from "@/lib/media/thumbnail-client";
import { eatenBound } from "@/lib/nutrition-display";
import type { LoggedFood, LoggedItem } from "@/lib/types";

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100));
const ON_OLIVE = "text-caption font-normal text-charcoal";

export type PortionCorrection = {
  item: LoggedItem; supported: () => Promise<boolean>; correct: (grams: number) => Promise<CorrectionOutcome>;
  storedNote: () => string; report: (message: CorrectionMessage) => void;
};

export default function NoteSheet({
  title, subtitle, note, entry, onSave, onSaved, onRemove, removeLabel = "Remove from this day",
  onLogAgain, correction, onClose,
}: {
  title: string; subtitle?: string; note: string; entry?: LoggedFood;
  onSave: (note: string) => void | Promise<void>; onSaved?: (before: string, after: string) => void;
  onRemove?: () => void; removeLabel?: string; onLogAgain?: () => void;
  correction?: PortionCorrection; onClose: () => void;
}) {
  const [text, setText] = useState(note), typed = useRef(note), saved = useRef(canonicalNote(note));
  const [opened, setOpened] = useState(() => canonicalNote(note)), feedback = useActionFeedback();
  const [confirmingRemove, setConfirmingRemove] = useState(false), thumb = useEntryPhoto(entry?.id ?? null);
  const closeFailed = useRef(false), [correcting, setCorrecting] = useState(false);

  const close = () => { if (saved.current !== opened) onSaved?.(opened, saved.current); onClose(); };
  const save = async (closing = false) => {
    const next = canonicalNote(typed.current);
    if (next === saved.current) { if (closing) close(); return true; }
    const outcome = await feedback.run(async () => { await onSave(next); saved.current = next; },
      { kind: "commit", failureMessage: "Could not save your note. Please try again." });
    if (outcome.ok && closing) close();
    return outcome.ok;
  };
  const correctAmount = async (grams: number): Promise<CorrectionOutcome> => {
    if (!correction) return { status: "not_sent", reason: "unsupported" };
    if (!await save() || !await save()) return { status: "not_sent", reason: "note_waiting" };
    const outcome = await correction.correct(grams);
    const stored = canonicalNote(correction.storedNote());
    if (outcome.status !== "removed" && stored !== saved.current && canonicalNote(typed.current) === saved.current) {
      saved.current = stored; typed.current = stored; setText(stored); setOpened(stored);
    }
    return outcome;
  };
  const dismiss = async () => { if (closeFailed.current) { close(); return; } if (!await save(true)) closeFailed.current = true; };

  return (
    <Sheet title={title} subtitle={subtitle} onClose={() => { void dismiss(); }}
      footer={
        <div className="flex flex-col gap-2.5">
          <ActionFeedbackToast notice={feedback.notice} onDismiss={feedback.dismiss} />
          <Button variant="primary" size="lg" block confirmLabel="Saved" {...feedback.controlProps} onClick={() => { void save(true); }}>Save note</Button>
          {onLogAgain && <Button block disabled={correcting} onClick={onLogAgain}>Log again now</Button>}
          {onRemove && !confirmingRemove && <Button variant="danger" block disabled={correcting} onClick={() => setConfirmingRemove(true)}>{removeLabel}</Button>}
          {onRemove && confirmingRemove && <div role="group" aria-label="Confirm remove" className="flex flex-col gap-2">
            <p className="m-0 px-0.5 text-caption text-graphite">Remove this entry? It comes off the day and its calories leave your totals.</p>
            <div className="flex gap-2.5">
              <Button block autoFocus onClick={() => setConfirmingRemove(false)}>Keep it</Button>
              <Button variant="danger" block disabled={correcting} onClick={onRemove}>Remove</Button>
            </div>
          </div>}
        </div>
      }>
      <div className="flex flex-col gap-4 px-0.5">
        {entry && (
          <section className="olive-panel flex flex-col gap-1.5 p-4">
            {/* eslint-disable-next-line @next/next/no-img-element -- signed Storage URL */}
            {thumb && <img src={thumb} alt="Your photo of this meal" className="mb-1.5 aspect-[4/3] w-full rounded-[12px] object-cover" />}
            <p className="m-0 text-body font-medium text-on-charcoal tabular-nums">
              <MacroLine values={entry.macros} bound={eatenBound(entry.nutritionPartial === true)} />
            </p>
            {entry.items?.length ? <>
              <ul className="m-0 flex list-none flex-col gap-1 p-0">
                {entry.items.map((i) => (
                  <li key={i.id} className={`flex justify-between gap-2 ${ON_OLIVE}`}>
                    <span className="min-w-0 truncate">{i.unit === "g" || i.portionLabel === amountLabel(i) ? amountLabel(i) : `${fmt(i.qty)} × ${i.portionLabel}`} {i.name}</span>
                    <span className="shrink-0 tabular-nums text-tiny font-normal text-muted"><MacroFigure macro="kcal" value={i.macros.kcal} /></span>
                  </li>
                ))}
              </ul>
              {entry.flags?.length ? <p className="m-0 text-tiny font-normal text-caution">off-plan: {flagWords(entry.flags)}</p> : null}
            </> : (
              <p className="m-0 text-tiny font-normal text-muted">
                {fmt(entry.qty)} × {entry.portionLabel}
                {entry.flags?.length ? <span className="text-caution"> · off-plan: {flagWords(entry.flags)}</span> : null}
              </p>
            )}
          </section>
        )}
        {correction && <CorrectPortion item={correction.item} supported={correction.supported} onCorrect={correctAmount} onReport={correction.report} onBusy={setCorrecting} />}
        <label className="flex flex-col gap-2">
          <span className="pl-1.5 text-tiny font-normal text-graphite">Note</span>
          <textarea value={text} onChange={(e) => { closeFailed.current = false; typed.current = e.target.value; setText(e.target.value); }}
            onBlur={() => { void save(); }} rows={4} autoFocus={!entry}
            placeholder="How it went, how you felt after, what you'd change…"
            className="well w-full resize-none px-4 py-3 text-body font-medium text-charcoal" />
        </label>
      </div>
    </Sheet>
  );
}
