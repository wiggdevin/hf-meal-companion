"use client";

import Chip from "@/components/ui/Chip";
import { useContext, useId, useState } from "react";
import { CommitWhileTyping } from "@/components/HeightField";
import { kgToLb, lbToKg, type WeightUnit } from "@/lib/health/units";

export type WeightFieldProps = {
  valueKg: number | null; unit: WeightUnit; onChange: (kg: number | null) => void;
  onUnitChange: (unit: WeightUnit) => void; commitWhileTyping?: boolean;
};

const KG_MIN = 20;
const KG_MAX = 400;
const ECHO_KG = 0.05;
const displayWeight = (kg: number | null, unit: WeightUnit) =>
  kg === null ? "" : String(Math.round((unit === "lb" ? kgToLb(kg) : kg) * 10) / 10);

export default function WeightField({ valueKg, unit, onChange, onUnitChange, commitWhileTyping }: WeightFieldProps) {
  const id = useId();
  const contextLive = useContext(CommitWhileTyping);
  const live = commitWhileTyping ?? contextLive;
  const [edited, setEdited] = useState(() => ({ valueKg, unit, display: displayWeight(valueKg, unit), error: null as string | null }));
  const sameValue = edited.valueKg === valueKg || (live && edited.valueKg !== null && valueKg !== null && Math.abs(edited.valueKg - valueKg) < ECHO_KG);
  const current = sameValue && edited.unit === unit ? edited : { valueKg, unit, display: displayWeight(valueKg, unit), error: null };

  function edit(raw: string) {
    if (raw.trim() === "") {
      setEdited({ ...current, display: raw, error: null, ...(live ? { valueKg: null } : {}) });
      if (live) onChange(null);
      return;
    }
    const value = Number(raw);
    const kg = unit === "lb" ? lbToKg(value) : value;
    if (!Number.isFinite(value) || kg < KG_MIN || kg > KG_MAX) {
      setEdited({ ...current, display: raw, ...(live ? { valueKg: null } : {}), error: unit === "lb" ? "Enter a weight from 44 to 882 lb." : "Enter a weight from 20 to 400 kg." });
      if (live && valueKg !== null) onChange(null);
      return;
    }
    const committed = Math.round(kg * 1000) / 1000;
    setEdited({ ...current, display: raw, error: null, ...(live ? { valueKg: committed } : {}) });
    if (live) onChange(committed);
  }

  function commit() {
    if (current.display.trim() === "") { onChange(null); return; }
    const value = Number(current.display);
    const kg = unit === "lb" ? lbToKg(value) : value;
    if (Number.isFinite(value) && kg >= KG_MIN && kg <= KG_MAX) onChange(Math.round(kg * 1000) / 1000);
  }

  return (
    <fieldset className="m-0 flex min-w-0 flex-col gap-2.5 border-0 p-0">
      <legend className="mb-1.5 text-caption font-medium text-charcoal">Weight</legend>
      <div className="pill-in grid min-h-11 grid-cols-2 gap-1 p-1" aria-label="Weight unit">
        {(["lb", "kg"] as const).map((c) => (
          <Chip key={c} aria-label={c === "lb" ? "Pounds" : "Kilograms"} selected={unit === c} onClick={() => onUnitChange(c)}>{c}</Chip>
        ))}
      </div>
      <label htmlFor={`${id}-weight`} className="flex min-w-0 flex-col gap-1.5 text-tiny text-muted">
        {unit === "lb" ? "Pounds" : "Kilograms"}
        <input id={`${id}-weight`} aria-label={`Weight in ${unit === "lb" ? "pounds" : "kilograms"}`}
          inputMode="decimal" value={current.display} onChange={(e) => edit(e.target.value)} onBlur={commit}
          placeholder={unit} className="well min-h-11 min-w-0 bg-transparent px-3 text-body text-charcoal tabular-nums outline-none placeholder:text-muted" />
      </label>
      {current.error && <p role="alert" className="m-0 text-caption text-alert">{current.error}</p>}
    </fieldset>
  );
}
