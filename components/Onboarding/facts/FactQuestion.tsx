"use client";

import { useId, useState, type FormEvent, type ReactNode } from "react";
import Button from "@/components/ui/Button";
import { CHIP_FILL } from "@/components/Onboarding/facts/chip-fill";
import { GoalPillRow } from "@/components/Onboarding/facts/GoalPillRow";
import { SexChipRow } from "@/components/Onboarding/facts/SexChipRow";
import { factValue, type Goal, type OnboardingFactKey, type OnboardingFacts, type SexAnswer } from "@/components/Onboarding/facts/types";
import { ageFromBirthYear, birthYearFromAge } from "@/components/Onboarding/facts/unit-echo";
import { cmToFtIn } from "@/lib/units/height";
import { kgToLb } from "@/lib/health/units";
import { AGE_RANGE, parseAge, parseHeight, parseWeight } from "@/lib/profile/height-parse";

export const FIELD_CLASS = `${CHIP_FILL} min-h-12 w-full min-w-0 rounded-[16px] px-3 text-body text-charcoal outline-none placeholder:text-muted focus-visible:ring-2 focus-visible:ring-[rgb(var(--ink-rgb)/0.55)]`;
export type FactAnswer =
  | { key: "birthYear"; value: number } | { key: "heightCm"; value: number } | { key: "weightKg"; value: number }
  | { key: "goal"; value: Goal } | { key: "sex"; value: SexAnswer };
export const QUESTION: Partial<Record<OnboardingFactKey, string>> = {
  birthYear: "How old are you?", sex: "For the calorie math: male, female, or prefer not to say?",
  heightCm: "How tall are you?", weightKg: "What do you weigh now?", goal: "What’s your main goal right now?",
};

function TextForm({ question, label, initial, parse, errorText, suffix, placeholder, inputMode, hintFor, onSave }: {
  question: string; label: string; initial: string; parse: (text: string) => number | null;
  errorText: string; suffix?: string; placeholder: string; inputMode: "numeric" | "decimal" | "text";
  hintFor?: (text: string) => string | null; onSave: (value: number, unchanged: boolean) => void;
}) {
  const [questionId, inputId, hintId] = [useId(), useId(), useId()]; const [text, setText] = useState(initial);
  const parsed = parse(text); const unchanged = initial !== "" && text === initial;
  const hint = !unchanged && hintFor ? hintFor(text) : null; const showSuffix = suffix && /^\s*\d+(?:\.\d*)?\s*$/.test(text);
  return <form aria-labelledby={questionId} onSubmit={(e: FormEvent) => { e.preventDefault(); if (parsed !== null) onSave(parsed, unchanged); }} className="flex w-full flex-col gap-3">
    <h2 id={questionId} className="m-0 font-display text-[28px] font-normal leading-[1.1] tracking-display-md text-charcoal">{question}</h2>
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <label htmlFor={inputId} className="text-caption text-graphite">{label}</label>
      <span className="relative flex items-center">
        <input id={inputId} type="text" inputMode={inputMode} autoComplete="off" autoCorrect="off" spellCheck={false}
          enterKeyHint="done" placeholder={placeholder} value={text} aria-describedby={hint ? hintId : undefined}
          autoFocus onChange={(e) => setText(e.target.value)} className={`${FIELD_CLASS} ${showSuffix ? "pr-12" : ""}`} />
        {showSuffix && <span aria-hidden="true" className="pointer-events-none absolute right-3 text-body text-muted">{suffix}</span>}
      </span>
      {hint && <p id={hintId} className="m-0 text-caption text-graphite" aria-live="polite">{hint}</p>}
    </div>
    {text.trim() !== "" && parsed === null && <p role="alert" className="m-0 text-caption text-alert">{errorText}</p>}
    <Button type="submit" variant="primary" size="lg" block disabled={parsed === null}>Next</Button>
  </form>;
}

export function FactQuestion({ field, facts, today = new Date(), onAnswer }: {
  field: OnboardingFactKey; facts: OnboardingFacts; today?: Date; onAnswer: (answer: FactAnswer) => void;
}): ReactNode {
  const seed = `${field}:${String(facts[field] ?? "")}`;
  if (field === "birthYear") {
    const known = factValue(facts, "birthYear");
    return <TextForm key={seed} question={QUESTION.birthYear!} label="Age" suffix="yrs" placeholder="e.g. 34" inputMode="numeric"
      initial={known !== undefined ? String(ageFromBirthYear(known, today)) : ""} parse={(t) => parseAge(t)}
      errorText={`Type your age in years, from ${AGE_RANGE.min} to ${AGE_RANGE.max}.`}
      onSave={(age, same) => onAnswer({ key: "birthYear", value: same && known !== undefined ? known : birthYearFromAge(age, today) })} />;
  }
  if (field === "heightCm") {
    const known = factValue(facts, "heightCm");
    const fmt = known !== undefined ? (() => { const { ft, in: inches } = cmToFtIn(known); return `${ft}'${inches}"`; })() : "";
    return <TextForm key={seed} question={QUESTION.heightCm!} label="Height" placeholder="e.g. 5 10" inputMode="text" initial={fmt}
      parse={(t) => parseHeight(t)?.cm ?? null} errorText={`Type your height in feet and inches, like 5 10 or 5'10".`}
      hintFor={(t) => { const p = parseHeight(t); return p ? `${p.ft} ft ${p.inches} in` : null; }}
      onSave={(cm, same) => onAnswer({ key: "heightCm", value: same && known !== undefined ? known : cm })} />;
  }
  if (field === "weightKg") {
    const known = factValue(facts, "weightKg");
    return <TextForm key={seed} question={QUESTION.weightKg!} label="Weight" suffix="lb" placeholder="e.g. 170" inputMode="decimal"
      initial={known !== undefined ? String(Math.round(kgToLb(known) * 10) / 10) : ""} parse={(t) => parseWeight(t)?.kg ?? null}
      errorText="Type your weight in pounds, like 170."
      onSave={(kg, same) => onAnswer({ key: "weightKg", value: same && known !== undefined ? known : kg })} />;
  }
  if (field === "sex") return <SexChipRow question={QUESTION.sex} value={factValue(facts, "sex")} onSelect={(v) => onAnswer({ key: "sex", value: v })} />;
  return field === "goal" ? <GoalPillRow question={QUESTION.goal} value={factValue(facts, "goal")} onSelect={(v) => onAnswer({ key: "goal", value: v })} /> : null;
}
