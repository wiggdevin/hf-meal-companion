"use client";

import { useId } from "react";
import Button from "@/components/ui/Button";
import { DisclosurePanel } from "@/components/ui/Disclosure";
import KcalText from "@/components/ui/KcalText";
import type { Macros } from "@/lib/types";
import type { PlanPreviewMeal } from "@/lib/onboarding/plan-preview";
import { clock12, type PlanNote } from "@/components/Onboarding/v2/plan-answers";

export type RewardPlateFood = { id: string; name: string; role: "protein" | "carb" | "fat" };
export type RewardPlateTargets = { training: Macros; rest: Macros };
export type RewardAnswerEdit = { beat: "pace" | "day" | "practices" | "dislikes" | "cuisines" | "foods"; label: string; value: string };

const MacroLine = ({ title, macros }: { title: string; macros: Macros }) => (
  <section className="olive-panel flex flex-col gap-1 p-3">
    <span className="text-tiny font-normal text-muted">{title}</span>
    <strong className="text-heading font-light"><KcalText text={`${macros.kcal.toLocaleString()} kcal`} /></strong>
    <span className="text-tiny font-normal">{macros.protein} g protein · {macros.carbs} g carbs · {macros.fat} g fat</span>
  </section>
);

const ChangeList = ({ heading, testId, rows }: {
  heading: string; testId: string;
  rows: { key: string; dataAttr: Record<string, string>; label?: string; text: string; ariaLabel?: string; onClick?: () => void }[];
}) => rows.length === 0 ? null : (
  <section className="flex flex-col gap-2" aria-label={heading} data-testid={testId}>
    <h2 className="m-0 text-caption font-medium text-graphite">{heading}</h2>
    <ul className="m-0 flex flex-col gap-2 p-0">
      {rows.map((r) => (
        <li key={r.key} {...r.dataAttr} className="flex items-center justify-between gap-2 rounded-[16px] bg-fog px-3 py-2">
          {r.label ? <span className="flex min-w-0 flex-col"><span className="text-tiny font-normal text-muted">{r.label}</span><span className="text-caption text-charcoal">{r.text}</span></span>
            : <span className="text-caption text-charcoal">{r.text}</span>}
          {r.onClick && <Button variant="tertiary" size="sm" className="min-h-11 shrink-0" aria-label={r.ariaLabel} onClick={r.onClick}>Change</Button>}
        </li>
      ))}
    </ul>
  </section>
);

export default function RewardPlateCard({ targets, lovedFoods, meals = [], notes = [], onChangeNote,
  edits = [], onEdit, showNumbers, onToggleNumbers, starterFree = false }: {
  targets: RewardPlateTargets | null; lovedFoods: readonly RewardPlateFood[]; meals?: readonly PlanPreviewMeal[];
  notes?: readonly PlanNote[]; onChangeNote?: (beat: NonNullable<PlanNote["change"]>) => void;
  edits?: readonly RewardAnswerEdit[]; onEdit?: (beat: RewardAnswerEdit["beat"]) => void;
  showNumbers: boolean; onToggleNumbers: () => void; starterFree?: boolean;
}) {
  const numbersId = useId();
  if (!targets) return <div role="status" className="matte-reset well flex flex-col gap-2 p-4" data-testid="reward-plate-preparing">
    <p className="m-0 text-body text-charcoal">Putting your plate together…</p></div>;
  return <div className="matte-reset surface flex flex-col gap-4 rounded-[24px] p-5" data-testid="reward-plate-ready">
    <div className="flex flex-col gap-1" data-testid={starterFree ? "reward-plate-starter-free" : undefined}>
      <h1 className="m-0 text-balance font-display text-heading text-charcoal">{starterFree ? "You’re all set" : "Foods you’ll see in your plan"}</h1>
      <p className="m-0 text-caption text-graphite">
        {starterFree ? "Your targets and food rules are ready. No starter foods fit your rules, so your meals fill in as you add foods you eat. Add them any time in Foods."
          : "Your meals are built from these. Change them any time in Foods."}
      </p>
    </div>
    {meals.length > 0 && <section className="flex flex-col gap-2" aria-label="Your first meals today">
      <h2 className="m-0 text-caption font-medium text-graphite">Your first meals today</h2>
      <ul className="m-0 flex flex-col gap-2 p-0">{meals.map((m) => (
        <li key={m.label} className="matte-reset flex flex-col gap-0.5 rounded-[16px] bg-fog px-3 py-2.5">
          <span className="text-tiny font-normal text-muted">{m.label} · {clock12(m.time)}</span>
          <span className="text-body text-charcoal">{m.name}</span>
        </li>
      ))}</ul>
    </section>}
    {lovedFoods.length > 0 && <ul className="m-0 flex flex-wrap gap-2 p-0" aria-label="Foods in your plan">
      {lovedFoods.map((f) => <li key={f.id} className="inline-flex min-h-9 items-center rounded-full bg-fog px-3 text-caption text-charcoal">{f.name}</li>)}
    </ul>}
    <ChangeList heading="What we set for you" testId="plan-notes" rows={notes.map((n) => ({
      key: n.id, dataAttr: { "data-note": n.id }, text: n.text, ariaLabel: `Change: ${n.text}`,
      onClick: n.change ? () => onChangeNote?.(n.change!) : undefined,
    }))} />
    {onEdit && <ChangeList heading="Your answers" testId="reward-answer-edits" rows={edits.map((e) => ({
      key: e.beat, dataAttr: { "data-edit": e.beat }, label: e.label, text: e.value,
      ariaLabel: `Change ${e.label.toLowerCase()}`, onClick: () => onEdit(e.beat),
    }))} />}
    <Button size="sm" variant="tertiary" className="self-start" aria-expanded={showNumbers} aria-controls={numbersId} onClick={onToggleNumbers}>
      {showNumbers ? "Hide the numbers" : "See the numbers"}
    </Button>
    <DisclosurePanel id={numbersId} open={showNumbers} keepMounted={false}>
      <div className="flex flex-col gap-2" data-testid="reward-plate-numbers">
        <MacroLine title="Training day" macros={targets.training} />
        <MacroLine title="Rest day" macros={targets.rest} />
      </div>
    </DisclosurePanel>
  </div>;
}
