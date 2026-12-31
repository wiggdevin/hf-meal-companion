"use client";
import { useState } from "react";
import Button from "@/components/ui/Button";
import Chip from "@/components/ui/Chip";
import Disclosure from "@/components/ui/Disclosure";
import Notice from "@/components/ui/Notice";
import { generateProgram, readProgram, saveProgram, swapExercise, type Equipment,
  type StrengthProgram as Plan } from "@/lib/training/strength-program";
import { ChipGroup } from "./sets";
import type { Refusal, TrainingStore } from "./store";
import { AccountGate, Aside, BtnRow, H3_CLS, LIST_CLS, RowText, Stack, StatusLine, useStepFocus } from "./ui";

const COUNTS: Plan["count"][] = [2, 3, 4];
const EQUIPMENT: Record<Equipment, string> = { gym: "Gym", dumbbells: "Dumbbells only", bodyweight: "Bodyweight only" };
const summary = ({ count, equipment }: Plan) => `${count} days a week, ${EQUIPMENT[equipment].toLowerCase()}`;
/** Device-local strength program; drafts and movement swaps save only on "Save to this device". */
export default function StrengthProgram({ store, tz }: { store: TrainingStore; tz: string }) {
  return <AccountGate h={store.h}><Program store={store} tz={tz} /></AccountGate>;
}
function Program({ store, tz }: { store: TrainingStore; tz: string }) {
  const { h } = store;
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState<Plan | null>(null);
  const [draft, setDraft] = useState<Plan | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [count, setCount] = useState<Plan["count"]>(3);
  const [equipment, setEquipment] = useState<Equipment>("dumbbells");
  const [said, setSaid] = useState({ text: "", quiet: true });
  const [unsaved, setUnsaved] = useState(false);
  const [refusal, setRefusal] = useState<Refusal>(null);
  const [starting, setStarting] = useState(false);
  const step = draft !== null ? "draft" : saved === null || choosing ? "choose" : "saved";
  const { heading, markMoved } = useStepFocus(step);
  const toggle = (next: boolean) => {
    setOpen(next); if (next && !draft) { setSaid({ text: "", quiet: true }); setRefusal(null); setSaved(readProgram(h)); }
  };
  const go = (next: { draft: Plan | null; choosing: boolean; said?: string }) => {
    markMoved(); setUnsaved(false); setRefusal(null);
    setSaid({ text: next.said ?? "", quiet: false }); setDraft(next.draft); setChoosing(next.choosing);
  };
  const swap = (plan: Plan, day: number, at: number) => {
    const next = swapExercise(plan, day, at);
    const [before, after] = [plan.days[day].exercises[at], next.days[day].exercises[at]];
    setUnsaved(false); setDraft(next);
    setSaid(after === before ? { text: `There is no other movement for ${before}.`, quiet: false }
      : { text: `${before} is now ${after}.`, quiet: true });
  };
  const save = (plan: Plan) => {
    let kept = false; try { kept = saveProgram(h, plan); } catch { /* account gone */ }
    if (!kept) { setUnsaved(true); return; }
    setSaved(plan); go({ draft: null, choosing: false, said: "Saved to this device." });
  };
  const decline = () => go({ draft: null, choosing: false, said: saved ? "Your saved program is unchanged." : "Nothing was saved." });
  const start = async (plan: Plan, { name, exercises }: Plan["days"][number]) => {
    setStarting(true); setRefusal(await store.startRoutine(tz, name, exercises, plan.equipment === "bodyweight")); setStarting(false);
  };
  return (
    <Disclosure title="Strength program" heading={2} open={open} onOpenChange={toggle}><Stack>
      <h3 ref={heading} tabIndex={-1} className={H3_CLS}>
        {draft ? `Preview: ${summary(draft)}` : step === "saved" && saved ? summary(saved) : "Choose your week"}</h3>
      <StatusLine text={said.text} quiet={said.quiet} />
      {step === "choose" && <>
        <ChipGroup label="Training days a week">{COUNTS.map((n) => (
          <Chip key={n} aria-label={`${n} days a week`} selected={count === n} onClick={() => setCount(n)}>{n}</Chip>))}</ChipGroup>
        <ChipGroup label="Equipment">{(Object.keys(EQUIPMENT) as Equipment[]).map((v) => (
          <Chip key={v} selected={equipment === v} onClick={() => setEquipment(v)}>{EQUIPMENT[v]}</Chip>))}</ChipGroup>
        <BtnRow>
          <Button variant="secondary" onClick={() => go({ draft: generateProgram(count, equipment), choosing })}>Preview plan</Button>
          {saved && <Button variant="tertiary" onClick={decline}>Keep saved program</Button>}</BtnRow>
      </>}
      {draft && <>
        <ol className="m-0 flex list-none flex-col gap-3 p-0">{draft.days.map((day, d) => <li key={d} className="flex flex-col">
          <h4 className="m-0 break-words text-caption font-semibold text-charcoal">{day.name}</h4>
          <ol className={LIST_CLS}>{day.exercises.map((ex, i) => <li key={i} className="flex items-center gap-2">
            <span className="min-w-0 flex-1 break-words text-body text-charcoal">{ex}</span>
            <Button variant="ghost" aria-label={`Swap ${ex} in ${day.name}`} onClick={() => swap(draft, d, i)}>Swap</Button>
          </li>)}</ol>
        </li>)}</ol>
        <Aside>{saved ? "Saving replaces the program on this device. Your logged lifts stay the same." : "Nothing is saved yet."}</Aside>
        {unsaved && <Notice tone="error" title="This program couldn't be saved on this device">
          {saved ? "Your changes are still here, and the saved program is unchanged. Try saving again."
            : "Your preview is still here. Try saving again."}</Notice>}
        <BtnRow>
          <Button variant="secondary" onClick={() => save(draft)}>Save to this device</Button>
          <Button variant="tertiary" onClick={decline}>{saved ? "Decline changes" : "Decline plan"}</Button></BtnRow>
      </>}
      {step === "saved" && saved && <>
        <ul className={LIST_CLS}>{saved.days.map((day, d) => <li key={d} className="flex items-center gap-2 py-2">
          <RowText title={day.name} meta={day.exercises.join(", ")} basis="" />
          <Button variant="secondary" disabled={starting} aria-label={`Start ${day.name}`}
            onClick={() => { void start(saved, day); }}>Start</Button>
        </li>)}</ul>
        {refusal && <Notice tone="error" title={refusal.message} />}
        <Aside>{saved.equipment !== "bodyweight"
          ? "Record weight, reps and effort as you lift. Once the finished lift is saved to your account, tap Next time in it for an example of what to try next."
          : "Next time, in a finished lift, gives examples for weighted sets only. For bodyweight sets, compare with Last time as you lift."}</Aside>
        <BtnRow>
          <Button variant="tertiary" disabled={starting} onClick={() => go({ draft: saved, choosing: false })}>Change movements</Button>
          <Button variant="ghost" disabled={starting} onClick={() => {
            setCount(saved.count); setEquipment(saved.equipment); go({ draft: null, choosing: true }); }}>New plan</Button></BtnRow>
      </>}
    </Stack></Disclosure>);
}
