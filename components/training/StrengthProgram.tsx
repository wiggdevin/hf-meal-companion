"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import Button from "@/components/ui/Button";
import Chip from "@/components/ui/Chip";
import Disclosure from "@/components/ui/Disclosure";
import Notice from "@/components/ui/Notice";
import { isCurrent, onAccountGone } from "@/lib/device/account";
import {
  generateProgram, readProgram, saveProgram, swapExercise, type Equipment, type StrengthProgram as Plan,
} from "@/lib/training/strength-program";
import { ChipGroup } from "./SetFields";
import type { Refusal, TrainingStore } from "./store";

type Props = { store: TrainingStore; tz: string };
/** `quiet`: the screen shows it already, so only a screen reader is told. */
type Said = { text: string; quiet: boolean };

const COUNTS: Plan["count"][] = [2, 3, 4];
const EQUIPMENT: [Equipment, string][] = [["dumbbells", "Dumbbells only"], ["bodyweight", "Bodyweight only"]];
const NOTHING: Said = { text: "", quiet: true };
const summary = ({ count, equipment }: Plan) => `${count} days a week, ${equipment === "dumbbells" ? "dumbbells" : "bodyweight"} only`;

/**
 * A strength program: training days made from a number of days and the equipment at hand, kept on this
 * device for the account. What is previewed or swapped is a draft, written only by "Save to this device".
 * Starting a day makes an ordinary lift with its own copy of the names, so a later change of the program
 * changes no lift that exists. Another sign-in sees nothing of it.
 */
export default function StrengthProgram({ store, tz }: Props) {
  const { h } = store;
  const here = useSyncExternalStore(onAccountGone, () => isCurrent(h), () => true);
  return here ? <Program key={`${h.userId}:${h.epoch}`} store={store} tz={tz} /> : null;
}

function Program({ store, tz }: Props) {
  const { h } = store;
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState<Plan | null>(null);
  const [draft, setDraft] = useState<Plan | null>(null);
  /** Choosing days and equipment for a new plan while a saved one stands. */
  const [choosing, setChoosing] = useState(false);
  const [count, setCount] = useState<Plan["count"]>(3);
  const [equipment, setEquipment] = useState<Equipment>("dumbbells");
  const [said, setSaid] = useState(NOTHING);
  const [unsaved, setUnsaved] = useState(false);
  const [refusal, setRefusal] = useState<Refusal>(null);
  const [starting, setStarting] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);
  const step = draft !== null ? "draft" : saved === null || choosing ? "choose" : "saved";
  // The button that led to this step is gone, so the keyboard and a screen reader go on at its heading.
  useEffect(() => {
    if (moved.current) heading.current?.focus();
    moved.current = false;
  }, [step]);

  const toggle = (next: boolean) => {
    setOpen(next);
    if (!next || draft !== null) return; // a draft stays as it was left
    setSaid(NOTHING);
    setRefusal(null);
    setSaved(readProgram(h));
  };
  const go = (next: { draft: Plan | null; choosing: boolean; said?: string }) => {
    moved.current = true;
    setUnsaved(false);
    setRefusal(null);
    setSaid({ text: next.said ?? "", quiet: false });
    setDraft(next.draft);
    setChoosing(next.choosing);
  };
  const chooseNew = (plan: Plan) => {
    setCount(plan.count);
    setEquipment(plan.equipment);
    go({ draft: null, choosing: true });
  };
  const swap = (plan: Plan, day: number, at: number) => {
    const next = swapExercise(plan, day, at);
    const [before, after] = [plan.days[day].exercises[at], next.days[day].exercises[at]];
    setUnsaved(false);
    setDraft(next);
    setSaid(after === before ? { text: `There is no other movement for ${before}.`, quiet: false }
      : { text: `${before} is now ${after}.`, quiet: true });
  };
  const save = (plan: Plan) => {
    let kept = false;
    try { kept = saveProgram(h, plan); } catch { /* the account is gone, and this screen goes with it */ }
    if (!kept) { setUnsaved(true); return; }
    setSaved(plan);
    go({ draft: null, choosing: false, said: "Saved to this device." });
  };
  const decline = () => go({ draft: null, choosing: false,
    said: saved === null ? "Nothing was saved." : "Your saved program is unchanged." });
  const start = async (plan: Plan, { name, exercises }: Plan["days"][number]) => {
    setStarting(true);
    setRefusal(await store.startRoutine(tz, name, exercises, plan.equipment === "bodyweight"));
    setStarting(false);
  };

  return <Disclosure title="Strength program" heading={2} open={open} onOpenChange={toggle}>
    <div className="flex flex-col gap-3">
      <h3 ref={heading} tabIndex={-1} className="m-0 text-body font-semibold text-charcoal outline-none">
        {draft !== null ? `Preview: ${summary(draft)}` : step === "saved" && saved !== null ? summary(saved) : "Choose your week"}</h3>
      <p role="status" className={said.quiet || said.text === "" ? "sr-only" : "m-0 text-caption text-muted"}>{said.text}</p>

      {step === "choose" && <>
        <ChipGroup label="Training days a week">
          {COUNTS.map((n) => <Chip key={n} aria-label={`${n} days a week`} selected={count === n} onClick={() => setCount(n)}>{n}</Chip>)}
        </ChipGroup>
        <ChipGroup label="Equipment">
          {EQUIPMENT.map(([value, label]) => <Chip key={value} selected={equipment === value} onClick={() => setEquipment(value)}>{label}</Chip>)}
        </ChipGroup>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => go({ draft: generateProgram(count, equipment), choosing })}>Preview plan</Button>
          {saved !== null && <Button variant="tertiary" onClick={decline}>Keep saved program</Button>}
        </div>
      </>}

      {draft !== null && <>
        <ol className="m-0 flex list-none flex-col gap-3 p-0">
          {draft.days.map((day, d) => <li key={d} className="flex flex-col">
            <h4 className="m-0 break-words text-caption font-semibold text-charcoal">{day.name}</h4>
            <ol className="m-0 flex list-none flex-col divide-y divide-hairline p-0">
              {day.exercises.map((exercise, i) => <li key={i} className="flex items-center gap-2">
                <span className="min-w-0 flex-1 break-words text-body text-charcoal">{exercise}</span>
                <Button variant="ghost" aria-label={`Swap ${exercise} in ${day.name}`} onClick={() => swap(draft, d, i)}>Swap</Button>
              </li>)}
            </ol>
          </li>)}
        </ol>
        <Aside>{saved === null ? "Nothing is saved yet." : "Saving replaces the program on this device. Your logged lifts stay the same."}</Aside>
        {unsaved && <Notice tone="error" title="This program couldn't be saved on this device">
          {saved === null ? "Your preview is still here. Try saving again." : "Your changes are still here, and the saved program is unchanged. Try saving again."}</Notice>}
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => save(draft)}>Save to this device</Button>
          <Button variant="tertiary" onClick={decline}>{saved === null ? "Decline plan" : "Decline changes"}</Button>
        </div>
      </>}

      {step === "saved" && saved !== null && <>
        <ul className="m-0 flex list-none flex-col divide-y divide-hairline p-0">
          {saved.days.map((day, d) => <li key={d} className="flex items-center gap-2 py-2">
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="break-words text-body font-semibold text-charcoal">{day.name}</span>
              <span className="break-words text-caption text-muted">{day.exercises.join(", ")}</span>
            </div>
            <Button variant="secondary" disabled={starting} aria-label={`Start ${day.name}`} onClick={() => { void start(saved, day); }}>Start</Button>
          </li>)}
        </ul>
        {refusal && <Notice tone="error" title={refusal.message} />}
        <Aside>{saved.equipment === "dumbbells"
          ? "Record weight, reps and effort as you lift. Once the finished lift is saved to your account, tap Next time in it for an example of what to try next."
          : "Next time, in a finished lift, gives examples for weighted sets only. For bodyweight sets, compare with Last time as you lift."}</Aside>
        <div className="flex flex-wrap gap-2">
          <Button variant="tertiary" disabled={starting} onClick={() => go({ draft: saved, choosing: false })}>Change movements</Button>
          <Button variant="ghost" disabled={starting} onClick={() => chooseNew(saved)}>New plan</Button>
        </div>
      </>}
    </div>
  </Disclosure>;
}

function Aside({ children }: { children: ReactNode }) {
  return <p className="m-0 text-caption text-muted">{children}</p>;
}
