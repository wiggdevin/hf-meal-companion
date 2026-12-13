import {
  ADULT_AGE,
  ageOnBirthDate,
  isMinorOn,
  targetEligibility,
  type EligibilityProfile,
} from "@/lib/profile/rate-eligibility";

/** Thrown when a social feature is accessed without verified 18+ adult status. */
export class SocialAdultRequiredError extends Error {
  readonly code = "adult_only";
  readonly status = 403;

  constructor(message = "Social features require a verified adult account (18+).") {
    super(message);
    this.name = "SocialAdultRequiredError";
  }
}

/**
 * Strictly affirmative 18+ check from exact YYYY-MM-DD birthDate and reference onDate.
 * Missing, malformed, non-calendar (e.g. Feb 30), year-only, and future birth dates all fail closed (false).
 */
export function isVerifiedAdult(birthDate: string | null | undefined, onDate: string): boolean {
  if (typeof birthDate !== "string" || typeof onDate !== "string") return false;
  const age = ageOnBirthDate(birthDate, onDate);
  return age !== null && Number.isFinite(age) && age >= ADULT_AGE;
}

/** Asserts that `birthDate` verifies the account is at least 18 on `onDate`. */
export function assertVerifiedAdult(birthDate: string | null | undefined, onDate: string): void {
  if (!isVerifiedAdult(birthDate, onDate)) {
    throw new SocialAdultRequiredError();
  }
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

/**
 * Evaluates 07a adult community eligibility using the stricter of exact DOB, `isMinorOn`,
 * `minor_under_18` dietary profile, explicit 18+ affirmation, and social opt-in.
 * Fails closed on any missing or conflicting age/profile evidence.
 */
export function evaluateStrictAdultEligibility(
  input: StrictAdultEligibilityInput,
): StrictAdultEligibilityResult {
  if (!input.adultVerified) {
    return { allowed: false, reason: "adult_required" };
  }
  if (typeof input.birthDate !== "string" || !isVerifiedAdult(input.birthDate, input.onDate)) {
    return { allowed: false, reason: "adult_required" };
  }

  const birthDateYear = Number(input.birthDate.slice(0, 4));
  if (!Number.isInteger(birthDateYear) || isMinorOn(birthDateYear, input.onDate, input.birthDate)) {
    return { allowed: false, reason: "adult_required" };
  }

  if (input.birthYear !== undefined && input.birthYear !== null) {
    if (
      typeof input.birthYear !== "number"
      || !Number.isInteger(input.birthYear)
      // Onboarding stores a typed age as `currentYear - age`, one year high before the birthday.
      || (input.birthYear !== birthDateYear && input.birthYear !== birthDateYear + 1)
      || isMinorOn(input.birthYear, input.onDate, input.birthDate)
      || isMinorOn(input.birthYear, input.onDate)
    ) {
      return { allowed: false, reason: "adult_required" };
    }
  }

  if (input.fallbackBirthDate !== undefined && input.fallbackBirthDate !== null) {
    if (
      input.fallbackBirthDate !== input.birthDate
      || !isVerifiedAdult(input.fallbackBirthDate, input.onDate)
    ) {
      return { allowed: false, reason: "adult_required" };
    }
  }

  const eligibility = targetEligibility({
    profiles: input.dietaryProfiles ?? [],
    birthYear: typeof input.birthYear === "number" ? input.birthYear : birthDateYear,
    onDate: input.onDate,
  });
  if (eligibility.minor) {
    return { allowed: false, reason: "adult_required" };
  }

  if (!input.socialOptedIn) {
    return { allowed: false, reason: "social_opt_in_required" };
  }

  return { allowed: true, birthDate: input.birthDate, birthYear: birthDateYear };
}
