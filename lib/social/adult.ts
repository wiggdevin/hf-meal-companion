import { ADULT_AGE, ageOnBirthDate } from "@/lib/profile/rate-eligibility";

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
