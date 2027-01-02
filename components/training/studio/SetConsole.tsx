"use client";
import { useId, useRef, useState, type KeyboardEvent, type MouseEvent, type Ref } from "react";
import { flushSync } from "react-dom";
import { tapFeedback } from "@/components/jados/phone-motion";
import Button from "@/components/ui/Button";
import Chip from "@/components/ui/Chip";
import Disclosure from "@/components/ui/Disclosure";
import Field from "@/components/ui/Field";
import type { SetDraft } from "@/lib/training/device-prefs";
import { clockText, parseFigure, sideText } from "@/lib/training/figures";
import { focusAfter } from "../place";
import { isBodyweightMove, isOneSided } from "@/lib/training/movement-guide";
import { MAX_LOAD } from "@/lib/training/shared";
import { loadStep } from "@/lib/training/strength-program";
import { BUSY, checkDraft, ChipGroup, LOAD_LABEL, SetKind } from "../sets";
import { AlertLine } from "../ui";

const RESTS = [0, 60, 90, 120, 180];
const MAX_REPS = 1000;
/** Moves a typed figure one step, never below 0. More counts an empty field from 0; less leaves it empty, so no zero is made up. */
export function stepped(text: string, by: number, max: number): string {
  const { value, valid } = parseFigure(text, { min: 0, max });
  if (!valid || (value === null && by < 0)) return text;
  return String(Number(Math.min(max, Math.max(0, (value ?? 0) + by)).toFixed(2)));
}
function Stepper({ moreRef, label, unit, value, error, step, max, less, more, mode, onChange }: {
  moreRef?: Ref<HTMLButtonElement>; label: string; unit?: string; value: string; error: string | null; step: number; max: number; less: string; more: string;
  mode: "decimal" | "numeric"; onChange: (t: string) => void;
}) {
  const id = useId();
  const move = (by: number) => { tapFeedback("light"); onChange(stepped(value, by, max)); };
  return <div className="flex min-w-0 flex-col gap-1">
    <div className="flex items-baseline gap-1.5 text-caption"><label htmlFor={id} className="truncate text-muted">{label}</label>
      {unit && <span id={`${id}-unit`} className="font-semibold">{unit}</span>}</div>
    <div className="lift-stepper" data-invalid={error !== null || undefined}>
      <button type="button" aria-label={less} onClick={() => move(-step)}><span aria-hidden="true">−</span></button>
      <input id={id} className="numeral" inputMode={mode} autoComplete="off" placeholder="–" value={value}
        aria-invalid={error ? "true" : undefined} aria-describedby={[unit && `${id}-unit`, error && `${id}-error`].filter(Boolean).join(" ") || undefined}
        onFocus={(e) => e.target.select()} onChange={(e) => onChange(e.target.value)} />
      <button ref={moreRef} type="button" aria-label={more} onClick={() => move(step)}><span aria-hidden="true">+</span></button></div>
    {error && <span id={`${id}-error`} role="alert" className="text-tiny text-alert">{error}</span>}</div>;
}
/** The next set, built for a sweaty thumb: two steppers and one large button. Everything rarer waits in the row below. */
export default function SetConsole({ ref, draft, hold, extra, number, rest, past, saving, onChange, onAdd, onStale, onRest }: {
  ref: Ref<HTMLDivElement>; draft: SetDraft; hold?: boolean; extra?: boolean; number: number; rest: number; past: boolean; saving: boolean;
  onChange: (n: SetDraft) => void; onAdd: (done: boolean, tapped: number) => void; onRest: (s: number) => void; onStale: () => void;
}) {
  const id = useId();
  const { errors, valid } = checkDraft(draft);
  const name = [`set ${number}`, sideText(draft.side)].filter(Boolean).join(", ");
  // A redraw between press and release must never retarget the tap to a different set.
  const target = JSON.stringify([draft.exercise, draft.side, number]);
  const pressed = useRef<{ target: string; pointer: boolean } | null>(null);
  const cancel = () => { pressed.current = null; };
  const press = {
    onPointerDown: () => { pressed.current = { target, pointer: true }; },
    onPointerCancel: cancel, onBlur: cancel,
    onKeyDown: (event: KeyboardEvent) => {
      if (!event.repeat && (event.key === " " || event.key === "Enter")) pressed.current = { target, pointer: false };
    },
  };
  const commit = (done: boolean, event: MouseEvent) => {
    const shown = pressed.current;
    cancel();
    // A zero-detail activation (keyboard or assistive tech) is independent of an abandoned pointer press.
    if (shown && shown.pointer === (event.detail > 0) && shown.target !== target) return onStale();
    onAdd(done, event.timeStamp);
  };
  const busy = saving ? BUSY : {};
  // Bodyweight alone has no weight to enter. Once a weight is asked for its field stays, also while it is being cleared.
  const [added, setAdded] = useState(""); const more = useRef<HTMLButtonElement>(null);
  const bare = draft.kind === "bodyweight" && draft.load === "" && added !== draft.exercise && isBodyweightMove(draft.exercise);
  return <div ref={ref} tabIndex={-1} role="group" aria-label={`Next: ${name}`} className="flex flex-col gap-3 outline-none">
    <div className="grid grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] gap-2">
      {bare ? <div className="flex min-w-0 flex-col gap-1"><span className="text-caption text-muted">Bodyweight</span>
        <Button variant="secondary" block className="min-h-17" onClick={(e) => {
          const pressed = e.currentTarget; flushSync(() => setAdded(draft.exercise)); focusAfter(pressed, more.current); }}>Add weight</Button></div>
        : <Stepper moreRef={more} label={LOAD_LABEL[draft.kind]} unit={draft.unit} value={draft.load} error={errors.load} step={loadStep(draft.exercise)[draft.unit]} max={MAX_LOAD}
          less="Less weight" more="More weight" mode="decimal" onChange={(load) => { setAdded(draft.exercise); onChange({ ...draft, load }); }} />}
      {hold && !draft.reps ? <span className="self-center text-caption text-muted">Complete the set after the hold. No reps needed.</span> : <Stepper label="Reps" value={draft.reps} error={errors.reps} step={1} max={MAX_REPS}
        less="Fewer reps" more="More reps" mode="numeric" onChange={(reps) => onChange({ ...draft, reps })} />}</div>
    <Button {...press} variant={past ? "secondary" : "primary"} size="lg" block disabled={!valid} {...busy}
      onClick={(e) => commit(true, e)}>{`Complete ${name}`}</Button>
    <div className="flex items-center gap-2">
      {!bare && <div className="pill-in flex w-28 shrink-0 gap-1 p-1" role="group" aria-label="Unit">{(["kg", "lb"] as const).map((u) => (
        <Chip key={u} selected={draft.unit === u} onClick={() => onChange({ ...draft, unit: u })}>{u}</Chip>))}</div>}
      <Button {...press} variant="tertiary" className="flex-1" disabled={!valid} {...busy} onClick={(e) => commit(false, e)}>Add for later</Button></div>
    {errors.rpe && <AlertLine text={`Effort: ${errors.rpe}`} />}
    <Disclosure variant="row" size="sm" title="Bodyweight, sides and rest" divider>
      <div className="flex flex-col gap-3 pb-2"><SetKind draft={draft} onChange={onChange} />
        {extra ? <p className="m-0 text-caption">Rest between sets · {rest} seconds</p> : <ChipGroup label={draft.side && isOneSided(draft.exercise) ? "Rest after both sides" : "Rest after each set"}>{RESTS.map((s) => (
          <Chip key={s} selected={rest === s} onClick={() => onRest(s)}>{s === 0 ? "Off" : clockText(s)}</Chip>))}</ChipGroup>}
        <Field id={`${id}-rpe`} label="Effort, 1 to 10 (optional)" inputMode="decimal" autoComplete="off"
          hint="Or answer how many more you could have done while you rest." value={draft.rpe}
          onChange={(e) => onChange({ ...draft, rpe: e.target.value })} /></div>
    </Disclosure>
  </div>;
}
