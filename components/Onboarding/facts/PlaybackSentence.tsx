"use client";

import type { ReactNode } from "react";
import { CHIP_FILL } from "@/components/Onboarding/facts/chip-fill";
import { effectiveBand, factValue, type OnboardingFactKey, type OnboardingFacts } from "@/components/Onboarding/facts/types";
import { ageFromBirthYear, heightImperial, weightImperial } from "@/components/Onboarding/facts/unit-echo";

const LABELS: Record<string, Record<string, string>> = {
  goal: { lose_fat: "lose fat", recomp: "lose fat and build muscle", maintain: "keep what you have", gain_muscle: "build muscle" },
  sex: { male: "male", female: "female", unspecified: "sex not given" },
  activity: { sedentary: "mostly sitting", light: "lightly active", moderate: "moderately active", active: "active", very_active: "very active" },
};
const FIELD_NAME: Partial<Record<OnboardingFactKey, string>> = {
  birthYear: "age", sex: "sex", heightCm: "height", weightKg: "weight", goal: "goal", activity: "activity",
};
export const REQUIRED_FACT_ORDER: readonly OnboardingFactKey[] = ["birthYear", "sex", "heightCm", "weightKg", "goal"];
export const firstMissingField = (f: OnboardingFacts) => REQUIRED_FACT_ORDER.find((k) => effectiveBand(f, k) === "empty") ?? null;
export const firstUnconfirmedField = (f: OnboardingFacts) => REQUIRED_FACT_ORDER.find((k) => effectiveBand(f, k) !== "high") ?? null;
export const hasAnyHighConfidence = (f: OnboardingFacts) => REQUIRED_FACT_ORDER.some((k) => effectiveBand(f, k) === "high");

function valueLabel(key: OnboardingFactKey, facts: OnboardingFacts, today: Date): string {
  const v = factValue(facts, key);
  if (v === undefined) return "";
  if (key === "birthYear") return String(ageFromBirthYear(v as number, today));
  if (key === "heightCm") return heightImperial(v as number);
  if (key === "weightKg") return weightImperial(v as number);
  return LABELS[key]?.[v as string] ?? "";
}

export type PlaybackSentenceProps = {
  facts: OnboardingFacts; today?: Date; activeField?: OnboardingFactKey | null; onEdit: (key: OnboardingFactKey) => void;
};

export function PlaybackSentence({ facts, today = new Date(), activeField = null, onEdit }: PlaybackSentenceProps) {
  const body = (["birthYear", "sex", "heightCm", "weightKg", "activity"] as const).filter((k) => effectiveBand(facts, k) !== "empty");
  const goalBand = effectiveBand(facts, "goal");
  if (body.length === 0 && goalBand === "empty") return null;
  const chip = (key: OnboardingFactKey) => {
    const ghost = effectiveBand(facts, key) === "ghost";
    const label = valueLabel(key, facts, today);
    const name = FIELD_NAME[key] ?? key;
    // The week step owns activity, so there is no question to open from here.
    if (key === "activity") return <span key={key}>{ghost ? `${label}?` : label}</span>;
    return <button key={key} type="button" data-chip-kind={ghost ? "ghost" : "value"} aria-pressed={activeField === key}
      aria-label={ghost ? `Your ${name}: ${label}? Tap to confirm` : `Your ${name}: ${label}. Tap to change`}
      onClick={() => onEdit(key)}
      className={`${CHIP_FILL} mx-0.5 inline-flex min-h-11 items-center rounded-full px-3 align-middle font-sans text-body font-medium text-charcoal ${ghost ? "border border-dashed border-muted" : ""} ${activeField === key ? "ring-2 ring-[rgb(var(--ink-rgb)/0.55)]" : ""}`}>
      {ghost ? `${label}?` : label}
    </button>;
  };
  const parts: ReactNode[] = [];
  if (body.length > 0) {
    parts.push("You’re ");
    body.forEach((key, i) => { if (i > 0) parts.push(", "); parts.push(chip(key)); });
    if (goalBand !== "empty") parts.push(", and want to ", chip("goal"));
  } else parts.push("You want to ", chip("goal"));
  parts.push(".");
  return <p className="m-0 w-full font-serif text-heading-sm leading-[1.9] text-charcoal" data-testid="facts-recap">
    {parts.map((part, i) => (typeof part === "string" ? <span key={`t${i}`}>{part}</span> : part))}
  </p>;
}
