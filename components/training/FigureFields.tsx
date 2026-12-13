"use client";

import Chip from "@/components/ui/Chip";
import Field from "@/components/ui/Field";
import { MAX_WORKOUT_KCAL } from "@/lib/health/contract";
import type { DistanceUnit } from "@/lib/training/device-prefs";
import { parseFigure, toMetres, type Typed } from "@/lib/training/figures";
import { MAX_DISTANCE_M } from "@/lib/training/schema";
import { ChipGroup } from "./SetFields";

export const parseEffort = (text: string): Typed => parseFigure(text, { min: 1, max: 10, step: 1 });
export const parseEnergy = (text: string): Typed => parseFigure(text, { min: 0, max: MAX_WORKOUT_KCAL });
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

/** Effort and energy of a whole session: only what the person knows. */
export function EffortAndEnergy({ id, effort, energy, onEffort, onEnergy }: {
  id: string; effort: string; energy: string; onEffort: (text: string) => void; onEnergy: (text: string) => void;
}) {
  return <div className="flex items-start gap-2">
    <Field id={`${id}-effort`} label="Effort, 1 to 10 (optional)" className="flex-1" inputMode="numeric" autoComplete="off"
      value={effort} error={parseEffort(effort).valid ? null : "Enter a whole number, 1 to 10."}
      onChange={(e) => onEffort(e.target.value)} />
    <Field id={`${id}-energy`} label="Active energy, kcal (optional)" className="flex-1" inputMode="decimal" autoComplete="off"
      value={energy} error={parseEnergy(energy).valid ? null : "Enter a number of kcal."}
      onChange={(e) => onEnergy(e.target.value)} />
  </div>;
}
