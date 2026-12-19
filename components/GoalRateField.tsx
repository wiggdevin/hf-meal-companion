"use client";

import { useId } from "react";
import type { RateOutcome } from "@/lib/profile/energy";
import { DEFAULT_RATE_BP, RATE_PRESETS_BP } from "@/lib/profile/rate-goal";
import type { Goal } from "@/lib/types";
import GlassSelect from "@/components/ui/GlassSelect";

const PACE = ["Slow", "Steady", "Fast"] as const, kcal = new Intl.NumberFormat("en-US");
const pct = (bp: number, sign = true) => `${sign ? (bp < 0 ? "−" : "+") : ""}${Math.abs(bp) / 100}%`;
export const rateLabel = (goal: Goal, bp: number): string =>
  `${PACE[RATE_PRESETS_BP[goal].indexOf(bp)] ?? ""} · ${pct(bp)} of body weight a week${bp === DEFAULT_RATE_BP[goal] ? " (recommended)" : ""}`;
export const rateSentence = (goal: Goal, bp: number | null): string =>
  DEFAULT_RATE_BP[goal] === 0 ? "at maintenance" : bp === null || bp === 0 ? "at maintenance until you choose a rate" : `${bp < 0 ? "losing" : "gaining"} ${pct(bp, false)} of body weight a week`;
export function goalChangePatch(raw: string): { goal: Goal | null; goalRateBpWeek: number | null } {
  const goal = raw in DEFAULT_RATE_BP ? (raw as Goal) : null;
  return { goal, goalRateBpWeek: goal === null ? null : DEFAULT_RATE_BP[goal] };
}
export function rateClampCopy(outcome: RateOutcome, bp: number): string | null {
  if (outcome.bound === "rate_cap") {
    const eff = outcome.effectiveRatePctWeek;
    return `${pct(bp)}/week exceeds the plan limit. Using ${bp < 0 ? "20% below" : "10% above"} your current TDEE: ${kcal.format(outcome.targetKcal)} kcal/day, about ${eff < 0 ? "−" : "+"}${Math.abs(eff).toFixed(2)}%/week.`;
  }
  if (outcome.bound === "kcal_min") {
    const min = `${kcal.format(outcome.kcalMin)} kcal/day`;
    return `Your selected rate would fall below your ${min} nutrition minimum. Using ${min}; progress may be slower.`;
  }
  return null;
}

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
