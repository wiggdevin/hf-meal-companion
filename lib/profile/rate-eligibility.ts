/** Pure target-eligibility holds: under-18 refusal, 0-pace holds, and kidney standard protein. */
import { APP_NAME } from "@/lib/brand";

export const ADULT_AGE = 18;
export const STANDARD_PROTEIN_G_PER_KG = 0.8;
export const RATE_HOLDS = ["pregnancy", "breastfeeding", "eating_disorder", "kidney", "clinician_diet"] as const;
export type RateHold = (typeof RATE_HOLDS)[number];
export const SAFETY_CONDITION_TEXT = {
  pregnant: "Pregnant", breastfeeding: "Breastfeeding", clinicianDiet: "Diet set by my clinician",
} as const;
const CONDITION_PATTERNS: Readonly<Record<RateHold, RegExp>> = {
  pregnancy: /\bpregnan(?:t|cy)\b|\bexpecting\b/i,
  breastfeeding: /breast-?\s?feed|chest-?\s?feed|\blactat/i,
  eating_disorder: /\beating disorder|anorexi|bulimi|\barfid\b|\bbinge[- ]?eating\b/i,
  kidney: /\bkidney|\brenal\b|dialysis|\bckd\b/i,
  clinician_diet: /\bdiet set by my (?:clinician|doctor|dietitian)\b|\bclinician[- ]set diet\b/i,
};
const PROFILE_HOLDS: Readonly<Record<string, RateHold>> = {
  pregnancy: "pregnancy", lactation: "breastfeeding", eating_disorder_recovery: "eating_disorder",
  ckd: "kidney", ckd_dialysis: "kidney",
};
const MINOR_PROFILE_ID = "minor_under_18";
export const profileAffectsPace = (profileId: string): boolean =>
  Object.hasOwn(PROFILE_HOLDS, profileId) || profileId === MINOR_PROFILE_ID;
export type EligibilityProfile = { profileId: string; source?: string | null };
export type TargetEligibilitySignals = {
  conditions?: readonly string[] | null; profiles?: readonly EligibilityProfile[] | null;
  birthYear?: number | null; onDate?: string;
};
export type TargetEligibility = { holds: RateHold[]; minor: boolean };
export const NO_HOLDS: TargetEligibility = Object.freeze({ holds: [], minor: false }) as TargetEligibility;
export function targetEligibility(signals: TargetEligibilitySignals): TargetEligibility {
  const found = new Set<RateHold>();
  for (const text of signals.conditions ?? []) {
    if (typeof text !== "string") continue;
    for (const hold of RATE_HOLDS) if (CONDITION_PATTERNS[hold].test(text)) found.add(hold);
  }
  let minor = false;
  for (const p of signals.profiles ?? []) {
    if (Object.hasOwn(PROFILE_HOLDS, p.profileId)) found.add(PROFILE_HOLDS[p.profileId]);
    if (p.profileId === MINOR_PROFILE_ID) minor = true;
    if (p.source === "clinician_directed_per_user") found.add("clinician_diet");
  }
  if (signals.onDate && isMinorOn(signals.birthYear, signals.onDate)) minor = true;
  return { holds: RATE_HOLDS.filter((h) => found.has(h)), minor };
}
export type SafetyAnswers = {
  pregnancy?: "pregnant" | "breastfeeding" | "trying_to_conceive" | null;
  clinicianDiet?: boolean; conditionText?: string | null;
};

export function safetyConditionEntries(answers: SafetyAnswers): string[] {
  const out: string[] = [];
  if (answers.pregnancy === "pregnant") out.push(SAFETY_CONDITION_TEXT.pregnant);
  if (answers.pregnancy === "breastfeeding") out.push(SAFETY_CONDITION_TEXT.breastfeeding);
  if (answers.clinicianDiet) out.push(SAFETY_CONDITION_TEXT.clinicianDiet);
  const text = answers.conditionText?.trim();
  if (text) out.push(text.slice(0, 64));
  return out;
}
export const eligibilityFromSafetyAnswers = (answers: SafetyAnswers): TargetEligibility =>
  targetEligibility({ conditions: safetyConditionEntries(answers) });
export const ageOn = (birthYear: number, onDate: string): number => Number(onDate.slice(0, 4)) - birthYear;
function calendarDay(value: string | null | undefined): { y: number; m: number; d: number } | null {
  const match = typeof value === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) : null;
  if (!match) return null;
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const at = new Date(Date.UTC(y, m - 1, d));
  return at.getUTCFullYear() === y && at.getUTCMonth() === m - 1 && at.getUTCDate() === d ? { y, m, d } : null;
}

export function ageOnBirthDate(birthDate: string, onDate: string): number | null {
  const [born, on] = [calendarDay(birthDate), calendarDay(onDate)];
  if (!born || !on) return null;
  return on.y - born.y - (on.m > born.m || (on.m === born.m && on.d >= born.d) ? 0 : 1);
}
export const adultAgeUnconfirmed = (birthYear: number | null | undefined, onDate: string): boolean =>
  typeof birthYear === "number" && Number.isFinite(birthYear) && ageOn(birthYear, onDate) === ADULT_AGE;
export function isMinorOn(birthYear: number | null | undefined, onDate: string, birthDate?: string | null): boolean {
  if (typeof birthYear !== "number" || !Number.isFinite(birthYear)) return false;
  const exact = birthDate && calendarDay(birthDate)?.y === birthYear ? ageOnBirthDate(birthDate, onDate) : null;
  return (exact ?? ageOn(birthYear, onDate)) < ADULT_AGE;
}
export const paceAllowed = (eligibility: TargetEligibility | null | undefined): boolean =>
  !eligibility || eligibility.holds.length === 0;
export const standardProtein = (eligibility: TargetEligibility | null | undefined): boolean =>
  !!eligibility && eligibility.holds.includes("kidney");
export class AdultOnlyError extends Error {
  readonly code = "adult_only";
  constructor() {
    super(`${APP_NAME}'s plans are built for adults 18 and over.`);
    this.name = "AdultOnlyError";
  }
}
