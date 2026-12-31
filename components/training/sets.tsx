"use client";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import Button from "@/components/ui/Button";
import Chip from "@/components/ui/Chip";
import { DisclosurePanel } from "@/components/ui/Disclosure";
import Field from "@/components/ui/Field";
import Tag from "@/components/ui/Tag";
import type { WeightUnit } from "@/lib/health/units";
import { loadStore } from "@/lib/store";
import { readNoSides, readSetDraft, readTrainingPrefs, type DistanceUnit, type LoadKind, type SetDraft, type TrainingPrefs } from "@/lib/training/device-prefs";
import { loadText, parseFigure, repsText, setText, sideText, toMetres, type Typed } from "@/lib/training/figures";
import { isBodyweightMove, isOneSided } from "@/lib/training/movement-guide";
import type { PriorPerformance, TrainingSession, TrainingSet } from "@/lib/training/schema";
import { exerciseKey, liveSets, MAX_DISTANCE_M, MAX_LOAD, MAX_SESSION_KCAL, refuseChanged, refuseUnlessActive, SET_FIGURES, setNumber, sideCounts } from "@/lib/training/shared";
import { focusAfter } from "./place";
import type { Refusal, TrainingStore } from "./store";
import { AlertLine, BtnRow } from "./ui";

type Figures = Pick<TrainingSet, "load" | "unit" | "reps" | "rpe" | "side" | "bodyweight">;
export type DraftErrors = { load: string | null; reps: string | null; rpe: string | null };
const str = (n: number | null) => (n === null ? "" : String(n));
export const LOAD_LABEL: Record<LoadKind, string> = {
  weight: "Weight", bodyweight: "Added weight (optional)", assisted: "Weight of the help",
};
const KINDS: [LoadKind, string][] = [["weight", "Weight"], ["bodyweight", "Bodyweight"], ["assisted", "Assisted"]];
const SIDES: [SetDraft["side"], string][] = [[null, "Both"], ["left", "Left"], ["right", "Right"]];
export const parseEffort = (t: string): Typed => parseFigure(t, { min: 1, max: 10, step: 1 });
export const parseEnergy = (t: string): Typed => parseFigure(t, { min: 0, max: MAX_SESSION_KCAL });
export function parseDistance(t: string, unit: DistanceUnit): Typed {
  const parsed = parseFigure(t, { min: 0, max: MAX_DISTANCE_M }); if (parsed.value === null) return parsed;
  const m = toMetres(parsed.value, unit); return m <= MAX_DISTANCE_M ? { value: m, valid: true } : { value: null, valid: false };
}
export function checkDraft(d: SetDraft): { figures: Figures; errors: DraftErrors; valid: boolean } {
  const [load, reps, rpe] = [parseFigure(d.load, { min: 0, max: MAX_LOAD }),
    parseFigure(d.reps, { min: 0, max: 1000, step: 1 }), parseFigure(d.rpe, { min: 1, max: 10, step: 0.5 })];
  return {
    figures: { load: d.kind === "assisted" && load.value ? -load.value : load.value,
      unit: load.value === null ? null : d.unit, reps: reps.value, rpe: rpe.value, side: d.side, bodyweight: d.kind !== "weight" },
    errors: { load: load.valid ? null : `Enter a number from 0 to ${MAX_LOAD}, like 62.5.`,
      reps: reps.valid ? null : "Enter a whole number.", rpe: rpe.valid ? null : "Enter 1 to 10, in halves." },
    valid: load.valid && reps.valid && rpe.valid,
  };
}
export const draftOf = (set: Figures & { exercise: string }, fallbackUnit: WeightUnit): SetDraft => ({
  exercise: set.exercise, load: set.load === null ? "" : str(Math.abs(set.load)), unit: set.unit ?? fallbackUnit,
  reps: str(set.reps), rpe: str(set.rpe), side: set.side,
  kind: !set.bodyweight ? "weight" : set.load !== null && set.load < 0 ? "assisted" : "bodyweight", });
/** In a timed circuit (`timed`) the clock moves on and not the set, so a movement asks for its sides there only when one is picked by hand. */
export const nextDraft = (h: TrainingStore["h"], session: TrainingSession, exercise: string, unit: WeightUnit, timed = false): SetDraft => {
  const last = liveSets(session).findLast((s) => exerciseKey(s.exercise) === exerciseKey(exercise));
  const next: SetDraft = last ? { ...draftOf(last, unit), rpe: "" } : { exercise, load: "", unit, reps: "", rpe: "", side: null, kind: "weight" };
  const split = isOneSided(exercise) && !timed, sides = split && !readNoSides(h, exerciseKey(exercise));
  // Nothing recorded yet, also where a routine put the exercise there: the library says how it is done.
  if (!last || (!last.done && last.side === null && last.load === null && last.reps === null)) {
    return { ...next, side: sides ? "left" : null, kind: isBodyweightMove(exercise) ? "bodyweight" : next.kind };
  }
  return split ? { ...next, side: sides ? afterSet(next).side : null } : next;
};
/** Whether the set is the first of two sides that belong together: the other side follows at once. */
export function isFirstSide(session: TrainingSession, { exercise, side }: Pick<TrainingSet, "exercise" | "side">): boolean {
  if (side === null || !isOneSided(exercise)) return false;
  const { left, right } = sideCounts(liveSets(session).filter((s) => s.done && exerciseKey(s.exercise) === exerciseKey(exercise))); return left === right;
}
export const afterSet = (d: SetDraft): SetDraft =>
  ({ ...d, rpe: "", side: d.side === null ? null : d.side === "left" ? "right" : "left" });
export const draftUnit = (session: TrainingSession, prefs: TrainingPrefs, setting?: WeightUnit): WeightUnit =>
  liveSets(session).findLast((s) => s.unit !== null)?.unit ?? prefs.loadUnit ?? setting ?? "lb";
/** The unit a set without a weight is corrected in: its suggestion's, that of the same exercise, the one last picked in this lift, or the lift's own. */
const unitFor = (h: TrainingStore["h"], session: TrainingSession, set: TrainingSet): WeightUnit => set.suggestion?.unit
  ?? liveSets(session).findLast((s) => s.unit !== null && exerciseKey(s.exercise) === exerciseKey(set.exercise))?.unit
  ?? readSetDraft(h, session.id)?.unit ?? draftUnit(session, readTrainingPrefs(h), loadStore().settings.weightUnit);
export const nextSetNumber = (session: TrainingSession, d: Pick<SetDraft, "exercise" | "side">) =>
  liveSets(session).filter((s) => s.side === d.side && exerciseKey(s.exercise) === exerciseKey(d.exercise)).length + 1;
/** Last time's figures for this set. Where the library says how the movement is done, they turn no sides on or off, and a set without a weight
 *  turns no bodyweight off. */
export function priorDraft(prior: PriorPerformance, draft: SetDraft, number: number): SetDraft {
  const peers = prior.sets.filter((s) => s.side === draft.side); const of = peers.length > 0 ? peers : prior.sets;
  const was = of[Math.min(number, of.length) - 1], next = draftOf({ ...was, exercise: draft.exercise }, draft.unit);
  return { ...next, rpe: "", side: isOneSided(draft.exercise) ? draft.side : next.side, kind: isBodyweightMove(draft.exercise) && !was.bodyweight && was.load === null ? draft.kind : next.kind };
}
export function setsByExercise(session: TrainingSession): { name: string; sets: TrainingSet[] }[] {
  const groups = new Map<string, { name: string; sets: TrainingSet[] }>();
  for (const set of liveSets(session)) {
    const key = exerciseKey(set.exercise); const cur = groups.get(key);
    groups.set(key, { name: cur?.name ?? set.exercise, sets: [...(cur?.sets ?? []), set] });
  }
  return [...groups.values()];
}
export function ChipGroup({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  return <div className="flex min-w-0 flex-col gap-1"><span id={id} className="text-caption text-muted">{label}</span>
    <div className="pill-in flex gap-1 p-1" role="group" aria-labelledby={id}>{children}</div></div>;
}
export function SetFigures({ draft, errors, onChange }: { draft: SetDraft; errors: DraftErrors; onChange: (n: SetDraft) => void }) {
  const id = useId();
  return <div className="flex flex-col gap-3">
    <div className="flex items-start gap-2">
      <Field id={`${id}-load`} label={LOAD_LABEL[draft.kind]} className="flex-1" inputMode="decimal" autoComplete="off"
        value={draft.load} error={errors.load} onChange={(e) => onChange({ ...draft, load: e.target.value })} />
      <div className="w-32 shrink-0"><ChipGroup label="Unit">{(["kg", "lb"] as const).map((u) => (
        <Chip key={u} selected={draft.unit === u} onClick={() => onChange({ ...draft, unit: u })}>{u}</Chip>))}</ChipGroup></div></div>
    <div className="flex items-start gap-2">
      <Field id={`${id}-reps`} label="Reps" className="flex-1" inputMode="numeric" autoComplete="off"
        value={draft.reps} error={errors.reps} onChange={(e) => onChange({ ...draft, reps: e.target.value })} />
      <Field id={`${id}-rpe`} label="Effort, 1 to 10 (optional)" className="flex-1" inputMode="decimal" autoComplete="off"
        value={draft.rpe} error={errors.rpe} onChange={(e) => onChange({ ...draft, rpe: e.target.value })} />
    </div></div>;
}
export const SetKind = ({ draft, onChange }: { draft: SetDraft; onChange: (n: SetDraft) => void }) => <>
  <ChipGroup label="Load">{KINDS.map(([k, l]) => <Chip key={k} selected={draft.kind === k}
    onClick={() => onChange({ ...draft, kind: k })}>{l}</Chip>)}</ChipGroup>
  <ChipGroup label="Side">{SIDES.map(([s, l]) => <Chip key={l} selected={draft.side === s}
    onClick={() => onChange({ ...draft, side: s })}>{l}</Chip>)}</ChipGroup></>;
export const DistanceField = ({ id, text, unit, valid, onText, onUnit }: {
  id: string; text: string; unit: DistanceUnit; valid: boolean; onText: (t: string) => void; onUnit: (u: DistanceUnit) => void;
}) => <div className="flex items-start gap-2">
  <Field id={id} label="Distance (optional)" className="flex-1" inputMode="decimal" autoComplete="off" value={text}
    error={valid ? null : "Enter a distance, like 5.2."} onChange={(e) => onText(e.target.value)} />
  <div className="w-32 shrink-0"><ChipGroup label="Unit">{(["km", "mi"] as const).map((u) => (
    <Chip key={u} selected={unit === u} onClick={() => onUnit(u)}>{u}</Chip>))}</ChipGroup></div></div>;
/** A session has no field for where a run was, so its notes say it: the review shows them, and they can be corrected there. */
export const TREADMILL = "On a treadmill";
export const TreadmillChip = ({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) =>
  <div className="flex"><Chip selected={on} className={`flex-none ${on ? "" : "chip-idle"}`} onClick={() => onChange(!on)}>{TREADMILL}</Chip></div>;
export const EffortField = ({ id, text, onText }: { id: string; text: string; onText: (t: string) => void }) =>
  <Field id={id} label="Effort, 1 to 10 (optional)" className="flex-1" inputMode="numeric" autoComplete="off" value={text}
    error={parseEffort(text).valid ? null : "Enter a whole number, 1 to 10."} onChange={(e) => onText(e.target.value)} />;
export const EffortAndEnergy = ({ id, effort, energy, onEffort, onEnergy }: {
  id: string; effort: string; energy: string; onEffort: (t: string) => void; onEnergy: (t: string) => void;
}) => <div className="flex items-start gap-2">
  <EffortField id={`${id}-effort`} text={effort} onText={onEffort} />
  <Field id={`${id}-energy`} label="Active energy, kcal (optional)" className="flex-1" inputMode="decimal" autoComplete="off"
    value={energy} error={parseEnergy(energy).valid ? null : "Enter a number of kcal."} onChange={(e) => onEnergy(e.target.value)} /></div>;
/** Busy, not disabled: a disabled button would drop the keyboard's place on every set. */
export const BUSY = { "aria-disabled": true, "aria-busy": true } as const;
export function SetRow({ store, session, set, onComplete, onRemoved, busy = false, readOnly = false, live = false }: {
  store: TrainingStore; session: TrainingSession; set: TrainingSet; onComplete?: (s: TrainingSet, pressed: Element) => void;
  onRemoved: (pressed: Element) => void; busy?: boolean; readOnly?: boolean; live?: boolean;
}) {
  const [open, setOpen] = useState(false); const [unsaved, setUnsaved] = useState(false);
  const [opened, setOpened] = useState(0); const correct = useRef<HTMLButtonElement>(null);
  const completed = useRef<Element | null>(null);
  useEffect(() => {
    if (set.done && completed.current) focusAfter(completed.current, correct.current);
    completed.current = null;
  }, [set.done]);
  const [storing, setStoring] = useState(false); const panel = useId();
  // Closed by the pause, so resuming does not open it again by itself. What was typed or refused stays until it is saved or closed.
  if (readOnly && open && !unsaved) setOpen(false);
  const close = () => { setOpen(false); setUnsaved(false); };
  const name = [`Set ${setNumber(session, set.id)}`, sideText(set.side)].filter(Boolean).join(", ");
  return <li className="flex flex-col py-2"><div className="flex flex-wrap items-center gap-2">
    <div className="flex min-w-0 flex-1 basis-32 flex-col gap-0.5">
      <span className="flex items-center gap-2 text-caption font-semibold text-charcoal">
        {name}{!set.done && <Tag tone="yellow">Not done</Tag>}</span>
      <span className="break-words text-body text-graphite first-letter:uppercase">{setText(set)}</span>
      {set.suggestion && <span className="break-words text-caption text-muted">
        {`Suggested, not done: ${loadText({ ...set.suggestion, bodyweight: set.bodyweight })}, ${repsText(set.suggestion.reps)}`}</span>}
    </div>
    {!set.done && onComplete && <Button variant="secondary" aria-label={`Complete ${name} of ${set.exercise}`}
      {...(busy ? BUSY : {})} onClick={({ currentTarget }) => { completed.current = currentTarget; onComplete(set, currentTarget); }}>Complete</Button>}
    {(!readOnly || open) && <Button ref={correct} variant="ghost" aria-expanded={open} aria-controls={panel}
      aria-label={`Correct ${name} of ${set.exercise}`} {...(storing ? BUSY : {})}
      onClick={() => { if (storing) return; if (open) close(); else { setOpen(true); setOpened(opened + 1); } }}>{open ? "Close" : "Correct"}</Button>}
  </div><DisclosurePanel id={panel} open={open} keepMounted={false}>
    {/* A new one each time: opened again while it still folds away, it would go on from the set as it was before. */}
    <SetEditor key={opened} store={store} session={session} set={set} name={name} live={live} storing={storing} onRemoved={onRemoved}
      onDone={(pressed) => { close(); if (correct.current) focusAfter(pressed, correct.current); else onRemoved(pressed); /* It moved to another list. */ }} onEdit={() => setUnsaved(true)} onStoring={setStoring} /></DisclosurePanel></li>;
}
function SetEditor({ store, session, set, name, live, storing, onDone, onRemoved, onEdit, onStoring }: {
  store: TrainingStore; session: TrainingSession; set: TrainingSet; name: string; live: boolean;
  storing: boolean; onDone: (pressed: Element) => void; onRemoved: (pressed: Element) => void; onEdit: () => void; onStoring: (on: boolean) => void;
}) {
  const [seen] = useState(set);
  const [draft, setDraft] = useState<SetDraft>(() => draftOf(set, unitFor(store.h, session, set)));
  const sending = useRef(false);
  const edit = (next: SetDraft) => { onEdit(); setDraft(next); };
  const [refusal, setRefusal] = useState<Refusal>(null);
  const { figures, errors, valid } = checkDraft(draft);
  const exercise = draft.exercise.trim();
  const relabelled = seen.load !== null && seen.unit !== draft.unit && figures.load !== null;
  const write = async (op: "save" | "open" | "remove", pressed: Element) => {
    if (sending.current) return;
    // What is being stored takes no typing, so nothing newer is lost when it is done.
    sending.current = true; onEdit(); onStoring(true); setRefusal(null);
    const failed = await store.change(session.id, (s) => {
      if (live) refuseUnlessActive(s);
      refuseChanged(seen, s.sets.find((x) => x.id === seen.id), SET_FIGURES);
      return [op === "remove" ? { type: "set_remove", setId: seen.id, baseRev: seen.rev }
        : { type: "set_update", setId: seen.id, baseRev: seen.rev, patch: op === "open" ? { done: false } : { ...figures, exercise } }];
    });
    sending.current = false; onStoring(false); setRefusal(failed); if (!failed) (op === "remove" ? onRemoved : onDone)(pressed);
  };
  const held = storing ? BUSY : {};
  return <div className="flex flex-col gap-3 pb-2 pt-3">
    <fieldset disabled={storing} className="contents">
    <Field id={`exercise-${set.id}`} label="Exercise" value={draft.exercise} maxLength={120}
      error={exercise === "" ? "Enter the exercise." : null} onChange={(e) => edit({ ...draft, exercise: e.target.value })} />
    {seen.suggestion && <Button variant="tertiary"
      onClick={() => edit({ ...draftOf({ ...seen, ...seen.suggestion }, draft.unit), rpe: draft.rpe })}>Use the suggestion</Button>}
    <SetFigures draft={draft} errors={errors} onChange={edit} />
    {relabelled && <p className="m-0 text-caption text-graphite">
      {`Only the unit changes, not the number: ${seen.load} ${seen.unit} becomes ${figures.load} ${draft.unit}.`}</p>}
    <SetKind draft={draft} onChange={edit} /></fieldset>{refusal && <AlertLine text={refusal.message} />}
    <BtnRow>
      <Button variant="secondary" disabled={!valid || exercise === ""} {...held} onClick={(e) => { void write("save", e.currentTarget); }}>Save set</Button>
      {set.done && <Button variant="tertiary" {...held} onClick={(e) => { void write("open", e.currentTarget); }}>Mark as not done</Button>}
      <Button variant="danger" {...held} aria-label={`Remove ${name} of ${set.exercise}`} onClick={(e) => { void write("remove", e.currentTarget); }}>Remove set</Button>
    </BtnRow></div>;
}
