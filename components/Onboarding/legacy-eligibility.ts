import { mergeEligibility } from "@/components/Onboarding/v2/stored-eligibility";
import { safetyAnswersFrom, type SafetyRound } from "@/components/Onboarding/v2/plan-answers";
import { adultAgeUnconfirmed, eligibilityFromSafetyAnswers, isMinorOn, RATE_HOLDS, type TargetEligibility }
  from "@/lib/profile/rate-eligibility";
import type { OnboardingState } from "@/lib/profile/onboarding-state";

type PaceCheck = "answered" | "unanswered" | "unread";
type LegacyEligibility = { eligibility: TargetEligibility; known: TargetEligibility; check: PaceCheck };
type StoredRead = { status: "loading" | "ready" | "failed"; eligibility: TargetEligibility | null };

/** Hold pace until both safety round and stored eligibility read settle. */
export function legacyEligibility(round: SafetyRound | null, stored: StoredRead): LegacyEligibility {
  const read = stored.status === "ready" ? stored.eligibility : null;
  const known = mergeEligibility(round ? eligibilityFromSafetyAnswers(safetyAnswersFrom(round)) : null, read);
  const check: PaceCheck = round === null ? "unanswered" : read === null ? "unread" : "answered";
  if (check === "answered") return { eligibility: known, known, check };
  return { eligibility: { ...known, holds: RATE_HOLDS.filter((h) => h === "clinician_diet" || known.holds.includes(h)) }, known, check };
}

function draftBirthYear(state: OnboardingState): number | null {
  const year = Number(state.body.birthYear.trim());
  return state.body.birthYear.trim() !== "" && Number.isInteger(year) ? year : null;
}

export function needsBirthDate(state: OnboardingState, today: string): boolean {
  const year = draftBirthYear(state);
  return adultAgeUnconfirmed(year, today)
    && !(state.birthDate && state.birthDate.slice(0, 4) === String(year) && state.birthDate <= today);
}

export const legacyMinor = (state: OnboardingState, today: string, eligibility: TargetEligibility): boolean =>
  eligibility.minor || isMinorOn(draftBirthYear(state), today, state.birthDate);
