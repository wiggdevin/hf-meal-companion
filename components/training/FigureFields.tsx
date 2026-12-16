"use client";

import Chip from "@/components/ui/Chip";
import Field from "@/components/ui/Field";
import type { DistanceUnit } from "@/lib/training/device-prefs";
import { parseFigure, toMetres, type Typed } from "@/lib/training/figures";
import { MAX_DISTANCE_M, MAX_SESSION_KCAL } from "@/lib/training/shared";
import { ChipGroup } from "./SetFields";

export const parseEffort = (text: string): Typed => parseFigure(text, { min: 1, max: 10, step: 1 });
export const parseEnergy = (text: string): Typed => parseFigure(text, { min: 0, max: MAX_SESSION_KCAL });
/** In metres. The limit holds in either unit. */
export function parseDistance(text: string, unit: DistanceUnit): Typed {
  const typed = parseFigure(text, { min: 0, max: MAX_DISTANCE_M });
  if (typed.value === null) return typed;
  const metres = toMetres(typed.value, unit);
  return metres <= MAX_DISTANCE_M ? { value: metres, valid: true } : { value: null, valid: false };
}

export function DistanceField({ id, text, unit, valid, onText, onUnit }: {
  id: string; text: string; unit: DistanceUnit; valid: boolean;
  onText: (text: string) => void; onUnit: (unit: DistanceUnit) => void;
}) {
  return <div className="flex items-start gap-2">
    <Field id={id} label="Distance (optional)" className="flex-1" inputMode="decimal" autoComplete="off" value={text}
      error={valid ? null : "Enter a distance, like 5.2."} onChange={(e) => onText(e.target.value)} />
    <div className="w-32 shrink-0">
      <ChipGroup label="Unit">
        {(["km", "mi"] as const).map((u) => <Chip key={u} selected={unit === u} onClick={() => onUnit(u)}>{u}</Chip>)}
      </ChipGroup>
    </div>
  </div>;
}

export function EffortField({ id, text, onText }: { id: string; text: string; onText: (text: string) => void }) {
  return <Field id={id} label="Effort, 1 to 10 (optional)" className="flex-1" inputMode="numeric" autoComplete="off"
    value={text} error={parseEffort(text).valid ? null : "Enter a whole number, 1 to 10."}
    onChange={(e) => onText(e.target.value)} />;
}

/** Effort and energy of a whole session: only what the person knows. */
export function EffortAndEnergy({ id, effort, energy, onEffort, onEnergy }: {
  id: string; effort: string; energy: string; onEffort: (text: string) => void; onEnergy: (text: string) => void;
}) {
  return <div className="flex items-start gap-2">
    <EffortField id={`${id}-effort`} text={effort} onText={onEffort} />
    <Field id={`${id}-energy`} label="Active energy, kcal (optional)" className="flex-1" inputMode="decimal" autoComplete="off"
      value={energy} error={parseEnergy(energy).valid ? null : "Enter a number of kcal."}
      onChange={(e) => onEnergy(e.target.value)} />
  </div>;
}
