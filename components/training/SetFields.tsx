"use client";

import { useId, type ReactNode } from "react";
import Chip from "@/components/ui/Chip";
import Field from "@/components/ui/Field";
import type { LoadKind, SetDraft } from "@/lib/training/device-prefs";
import type { DraftErrors } from "./set-draft";

export function ChipGroup({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  return <div className="flex min-w-0 flex-col gap-1">
    <span id={id} className="text-caption text-muted">{label}</span>
    <div className="pill-in flex gap-1 p-1" role="group" aria-labelledby={id}>{children}</div>
  </div>;
}

const LOAD_LABEL: Record<LoadKind, string> = {
  weight: "Weight", bodyweight: "Added weight (optional)", assisted: "Weight of the help" };
const KINDS: [LoadKind, string][] = [["weight", "Weight"], ["bodyweight", "Bodyweight"], ["assisted", "Assisted"]];
const SIDES: [SetDraft["side"], string][] = [[null, "Both"], ["left", "Left"], ["right", "Right"]];

/** Load with its unit, reps and effort. */
export function SetFigures({ draft, errors, onChange }: {
  draft: SetDraft; errors: DraftErrors; onChange: (next: SetDraft) => void;
}) {
  const id = useId();
  return <div className="flex flex-col gap-3">
    <div className="flex items-start gap-2">
      <Field id={`${id}-load`} label={LOAD_LABEL[draft.kind]} className="flex-1" inputMode="decimal" autoComplete="off"
        value={draft.load} error={errors.load} onChange={(e) => onChange({ ...draft, load: e.target.value })} />
      <div className="w-32 shrink-0">
        <ChipGroup label="Unit">
          {(["kg", "lb"] as const).map((unit) => <Chip key={unit} selected={draft.unit === unit}
            onClick={() => onChange({ ...draft, unit })}>{unit}</Chip>)}
        </ChipGroup>
      </div>
    </div>
    <div className="flex items-start gap-2">
      <Field id={`${id}-reps`} label="Reps" className="flex-1" inputMode="numeric" autoComplete="off"
        value={draft.reps} error={errors.reps} onChange={(e) => onChange({ ...draft, reps: e.target.value })} />
      <Field id={`${id}-rpe`} label="Effort, 1 to 10 (optional)" className="flex-1" inputMode="decimal" autoComplete="off"
        value={draft.rpe} error={errors.rpe} onChange={(e) => onChange({ ...draft, rpe: e.target.value })} />
    </div>
  </div>;
}

/** Which side, and whether the load is a weight, the body, or help. */
export function SetKind({ draft, onChange }: { draft: SetDraft; onChange: (next: SetDraft) => void }) {
  return <>
    <ChipGroup label="Load">
      {KINDS.map(([kind, label]) => <Chip key={kind} selected={draft.kind === kind}
        onClick={() => onChange({ ...draft, kind })}>{label}</Chip>)}
    </ChipGroup>
    <ChipGroup label="Side">
      {SIDES.map(([side, label]) => <Chip key={label} selected={draft.side === side}
        onClick={() => onChange({ ...draft, side })}>{label}</Chip>)}
    </ChipGroup>
  </>;
}
