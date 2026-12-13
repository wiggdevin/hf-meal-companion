"use client";

import { useId, useState } from "react";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import { DisclosurePanel } from "@/components/ui/Disclosure";
import Tag from "@/components/ui/Tag";
import type { SetDraft } from "@/lib/training/device-prefs";
import { loadText, repsText, setText, sideText } from "@/lib/training/figures";
import type { TrainingSession, TrainingSet } from "@/lib/training/schema";
import { refuseChanged, SET_FIGURES, setNumber } from "@/lib/training/shared";
import { checkDraft, draftOf } from "./set-draft";
import { SetFigures, SetKind } from "./SetFields";
import type { Refusal, TrainingStore } from "./store";

export type RowProps = {
  store: TrainingStore; session: TrainingSession; set: TrainingSet;
  /** Completes an open set with the figures it shows. Absent once the session is over. */
  onComplete?: (set: TrainingSet) => void;
  /** The session takes no change any more. */
  readOnly?: boolean;
};

/** One set: its number, what was recorded, and the way to correct it. */
export default function SetRow({ store, session, set, onComplete, readOnly = false }: RowProps) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  const number = setNumber(session, set.id);
  const name = [`Set ${number}`, sideText(set.side)].filter(Boolean).join(", ");
  return <li className="flex flex-col py-2">
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex min-w-0 flex-1 basis-32 flex-col gap-0.5">
        <span className="flex items-center gap-2 text-caption font-semibold text-charcoal">{name}
          {!set.done && <Tag tone="yellow">Not done</Tag>}</span>
        <span className="break-words text-body text-graphite first-letter:uppercase">{setText(set)}</span>
        {set.suggestion && <span className="break-words text-caption text-muted">
          {`Suggested, not done: ${loadText({ ...set.suggestion, bodyweight: set.bodyweight })}, ${repsText(set.suggestion.reps)}`}
        </span>}
      </div>
      {!set.done && onComplete && <Button variant="secondary" aria-label={`Complete ${name} of ${set.exercise}`}
        onClick={() => onComplete(set)}>Complete</Button>}
      {!readOnly && <Button variant="ghost" aria-expanded={open} aria-controls={panel}
        aria-label={`Correct ${name} of ${set.exercise}`}
        onClick={() => setOpen(!open)}>{open ? "Close" : "Correct"}</Button>}
    </div>
    <DisclosurePanel id={panel} open={open} keepMounted={false}>
      <SetEditor store={store} session={session} set={set} name={name} onDone={() => setOpen(false)} />
    </DisclosurePanel>
  </li>;
}

function SetEditor({ store, session, set, name, onDone }: {
  store: TrainingStore; session: TrainingSession; set: TrainingSet; name: string; onDone: () => void;
}) {
  // The copy the person is looking at. A change from another device meanwhile is refused, not overwritten.
  const [seen] = useState(set);
  const [draft, setDraft] = useState<SetDraft>(() => draftOf(set, set.suggestion?.unit ?? "kg"));
  const [refusal, setRefusal] = useState<Refusal>(null);
  const { figures, errors, valid } = checkDraft(draft);
  const exercise = draft.exercise.trim();
  const relabelled = seen.load !== null && seen.unit !== draft.unit && figures.load !== null;

  async function write(op: "save" | "open" | "remove") {
    const failed = await store.change(session.id, (s) => {
      refuseChanged(seen, s.sets.find((x) => x.id === seen.id), SET_FIGURES);
      return [op === "remove" ? { type: "set_remove", setId: seen.id, baseRev: seen.rev }
        : { type: "set_update", setId: seen.id, baseRev: seen.rev,
          patch: op === "open" ? { done: false } : { ...figures, exercise } }];
    });
    setRefusal(failed);
    if (failed === null) onDone();
  }
  return <div className="flex flex-col gap-3 pb-2 pt-3">
    <Field id={`exercise-${set.id}`} label="Exercise" value={draft.exercise} maxLength={120}
      error={exercise === "" ? "Enter the exercise." : null}
      onChange={(e) => setDraft({ ...draft, exercise: e.target.value })} />
    {seen.suggestion && <Button variant="tertiary"
      onClick={() => setDraft({ ...draftOf({ ...seen, ...seen.suggestion }, draft.unit), rpe: draft.rpe })}>Use the suggestion</Button>}
    <SetFigures draft={draft} errors={errors} onChange={setDraft} />
    {relabelled && <p className="m-0 text-caption text-graphite">
      {`Only the unit changes, not the number: ${seen.load} ${seen.unit} becomes ${figures.load} ${draft.unit}.`}</p>}
    <SetKind draft={draft} onChange={setDraft} />
    {refusal && <p role="alert" className="m-0 text-caption text-alert">{refusal.message}</p>}
    <div className="flex flex-wrap gap-2">
      <Button variant="secondary" disabled={!valid || exercise === ""} onClick={() => { void write("save"); }}>Save set</Button>
      {set.done && <Button variant="tertiary" onClick={() => { void write("open"); }}>Mark as not done</Button>}
      <Button variant="danger" aria-label={`Remove ${name} of ${set.exercise}`}
        onClick={() => { void write("remove"); }}>Remove set</Button>
    </div>
  </div>;
}
