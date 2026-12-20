import { ADULT_AGE, ageOnBirthDate, isMinorOn, targetEligibility, type EligibilityProfile } from "@/lib/profile/rate-eligibility";

export class SocialAdultRequiredError extends Error {
  readonly code = "adult_only";
  readonly status = 403;
  constructor(message = "Social features require a verified adult account (18+).") {
    super(message);
    this.name = "SocialAdultRequiredError";
  }
}

export function isVerifiedAdult(birthDate: string | null | undefined, onDate: string): boolean {
  if (typeof birthDate !== "string" || typeof onDate !== "string") return false;
  const age = ageOnBirthDate(birthDate, onDate);
  return age !== null && Number.isFinite(age) && age >= ADULT_AGE;
}

export function assertVerifiedAdult(birthDate: string | null | undefined, onDate: string): void {
  if (!isVerifiedAdult(birthDate, onDate)) throw new SocialAdultRequiredError();
}

export type StrictAdultEligibilityInput = {
  birthDate: string | null | undefined;
  onDate: string;
  birthYear?: unknown;
  fallbackBirthDate?: string | null | undefined;
  adultVerified: boolean;
  socialOptedIn: boolean;
  dietaryProfiles?: readonly EligibilityProfile[] | null;
};

export type StrictAdultEligibilityResult =
  | { allowed: true; birthDate: string; birthYear: number }
  | { allowed: false; reason: "adult_required" | "social_opt_in_required" };

const DENY_ADULT: StrictAdultEligibilityResult = { allowed: false, reason: "adult_required" };

export function evaluateStrictAdultEligibility(input: StrictAdultEligibilityInput): StrictAdultEligibilityResult {
  if (!input.adultVerified || typeof input.birthDate !== "string" || !isVerifiedAdult(input.birthDate, input.onDate)) {
    return DENY_ADULT;
  }
  const birthDateYear = Number(input.birthDate.slice(0, 4));
  if (!Number.isInteger(birthDateYear) || isMinorOn(birthDateYear, input.onDate, input.birthDate)) return DENY_ADULT;

  if (input.birthYear !== undefined && input.birthYear !== null) {
    // Typed age is stored as `currentYear - age`, which may be one year high before the birthday.
    if (
      typeof input.birthYear !== "number"
      || !Number.isInteger(input.birthYear)
      || (input.birthYear !== birthDateYear && input.birthYear !== birthDateYear + 1)
      || isMinorOn(input.birthYear, input.onDate, input.birthDate)
      || isMinorOn(input.birthYear, input.onDate)
    ) return DENY_ADULT;
  }

  if (input.fallbackBirthDate != null && (input.fallbackBirthDate !== input.birthDate || !isVerifiedAdult(input.fallbackBirthDate, input.onDate))) {
    return DENY_ADULT;
  }

  const effectiveYear = typeof input.birthYear === "number" ? input.birthYear : birthDateYear;
  if (targetEligibility({ profiles: input.dietaryProfiles ?? [], birthYear: effectiveYear, onDate: input.onDate }).minor) {
    return DENY_ADULT;
  }
  if (!input.socialOptedIn) return { allowed: false, reason: "social_opt_in_required" };
  return { allowed: true, birthDate: input.birthDate, birthYear: birthDateYear };
}
