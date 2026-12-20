"use client";

import Chip from "@/components/ui/Chip";
import { createContext, useContext, useId, useState } from "react";
import { CM_MAX, CM_MIN, FEET_MAX, FEET_MIN, INCHES_MAX, INCHES_MIN, cmToFtIn, ftInToCm, isValidCm, isValidFtIn, type HeightUnit } from "@/lib/units/height";

export const CommitWhileTyping = createContext(false);
type HeightFieldProps = { valueCm: number | null; unit: HeightUnit; onChange: (cm: number | null) => void; onUnitChange: (unit: HeightUnit) => void; commitWhileTyping?: boolean };
const INPUT = "well min-h-11 min-w-0 bg-transparent px-3 text-body text-charcoal tabular-nums outline-none placeholder:text-muted";
const displayState = (valueCm: number | null, unit: HeightUnit) => {
  const imp = valueCm === null ? null : cmToFtIn(valueCm);
  return { cm: valueCm === null ? "" : String(Math.round(valueCm * 10) / 10), ft: imp ? String(imp.ft) : "", inches: imp ? String(imp.in) : "", valueCm, unit, error: null as string | null };
};

export default function HeightField({ valueCm, unit, onChange, onUnitChange, commitWhileTyping }: HeightFieldProps) {
  const id = useId(), contextLive = useContext(CommitWhileTyping), live = commitWhileTyping ?? contextLive;
  const [edited, setEdited] = useState(() => displayState(valueCm, unit));
  const display = edited.valueCm === valueCm && edited.unit === unit ? edited : displayState(valueCm, unit);

  const apply = (next: typeof display, empty: boolean, parsed: number | null, err: string) => {
    if (empty || parsed !== null) { setEdited({ ...next, error: null, ...(live ? { valueCm: parsed } : {}) }); if (live) onChange(parsed); return; }
    setEdited({ ...next, error: err, ...(live ? { valueCm: null } : {}) }); if (live && valueCm !== null) onChange(null);
  };
  const editCm = (raw: string) => {
    const cm = Number(raw);
    apply({ ...display, cm: raw }, !raw.trim(), isValidCm(cm) ? Math.round(cm * 10) / 10 : null, `Enter ${CM_MIN} to ${CM_MAX} cm.`);
  };
  const editImp = (key: "ft" | "inches", raw: string) => {
    const next = { ...display, [key]: raw }, ft = Number(next.ft), inc = Number(next.inches), cm = ftInToCm(ft, inc);
    apply(next, !next.ft.trim() && !next.inches.trim(), isValidFtIn(ft, inc) && isValidCm(cm) ? cm : null,
      `Enter ${FEET_MIN} to ${FEET_MAX} feet and ${INCHES_MIN} to ${INCHES_MAX} inches, within ${CM_MAX} cm.`);
  };
  const commitCm = () => { if (!display.cm.trim()) return onChange(null); const cm = Number(display.cm); if (isValidCm(cm)) onChange(Math.round(cm * 10) / 10); };
  const commitImp = () => {
    if (!display.ft.trim() && !display.inches.trim()) return onChange(null);
    const ft = Number(display.ft), inc = Number(display.inches), cm = ftInToCm(ft, inc); if (isValidFtIn(ft, inc) && isValidCm(cm)) onChange(cm);
  };

  return (
    <fieldset aria-label="Height" className="m-0 flex min-w-0 flex-col gap-2.5 border-0 p-0">
      <legend className="mb-1.5 text-caption font-medium text-charcoal">Height</legend>
      <div className="pill-in grid min-h-11 grid-cols-2 gap-1 p-1" aria-label="Height unit">
        <Chip aria-label="Feet and inches" selected={unit === "ft_in"} onClick={() => onUnitChange("ft_in")}>ft / in</Chip>
        <Chip aria-label="Centimetres" selected={unit === "cm"} onClick={() => onUnitChange("cm")}>cm</Chip>
      </div>
      {unit === "ft_in" ? (
        <div className="grid grid-cols-2 gap-3">
          {([["ft", "Feet", "ft", display.ft], ["inches", "Inches", "in", display.inches]] as const).map(([key, label, ph, val]) => (
            <label key={key} htmlFor={`${id}-${ph}`} className="flex min-w-0 flex-col gap-1.5 text-tiny text-muted">{label}
              <input id={`${id}-${ph}`} type="text" aria-label={label} inputMode="numeric" value={val} placeholder={ph}
                onChange={(e) => editImp(key, e.target.value)} onBlur={commitImp} className={INPUT} />
            </label>
          ))}
        </div>
      ) : (
        <label htmlFor={`${id}-cm`} className="flex min-w-0 flex-col gap-1.5 text-tiny text-muted">Centimetres
          <input id={`${id}-cm`} type="text" aria-label="Height in centimetres" inputMode="numeric" value={display.cm}
            placeholder="cm" onChange={(e) => editCm(e.target.value)} onBlur={commitCm} className={INPUT} />
        </label>
      )}
      {display.error && <p role="alert" className="m-0 text-caption text-alert">{display.error}</p>}
    </fieldset>
  );
}
