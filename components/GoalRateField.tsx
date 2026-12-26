"use client";

import { useId } from "react";
import type { RateOutcome } from "@/lib/profile/energy";
import { DEFAULT_RATE_BP, RATE_PRESETS_BP } from "@/lib/profile/rate-goal";
import type { Goal } from "@/lib/types";
import GlassSelect from "@/components/ui/GlassSelect";
import { rateClampCopy, rateLabel } from "./goal-rate-copy";

export default function GoalRateField({ goal, value, onChange, outcome, required = false, fieldClass, fieldClassName, labelClassName, captionClassName }: {
  goal: Goal; value: number | null; onChange: (bp: number) => void; outcome?: RateOutcome; required?: boolean;
  fieldClass: string; fieldClassName?: string; labelClassName: string; captionClassName: string;
}) {
  const id = useId(); if (DEFAULT_RATE_BP[goal] === 0) return null;
  const chosen = value !== null && RATE_PRESETS_BP[goal].includes(value) ? value : null;
  const clamp = chosen !== null && outcome ? rateClampCopy(outcome, chosen) : null;
  return (
    <div className="flex flex-col gap-2">
      <label className="flex flex-col gap-1"><span className={labelClassName}>How fast?</span>
        <GlassSelect aria-label="Goal rate" aria-describedby={`${id}-help`} className={fieldClassName ? `${fieldClass} ${fieldClassName}` : fieldClass}
          value={chosen === null ? "" : String(chosen)} onChange={(n) => onChange(Number(n))}
          options={[...(chosen === null ? [{ value: "", label: "Choose a rate", disabled: true }] : []), ...RATE_PRESETS_BP[goal].map((bp) => ({ value: String(bp), label: rateLabel(goal, bp) }))]} />
      </label>
      <p id={`${id}-help`} className={`m-0 ${captionClassName}`}>
        {chosen === null ? (required ? "Choose a rate to continue." : "Your plan stays at maintenance until you choose a rate.")
          : clamp ?? "Steady suits most people. Fast is held to 20% below your burn when losing and 10% above it when gaining."}
      </p>
    </div>
  );
}
