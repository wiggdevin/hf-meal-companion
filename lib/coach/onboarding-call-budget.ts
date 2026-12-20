// Onboarding model-call budget constants and client-side display check (server enforces via ratelimit.ts).
export const ONBOARDING_MAX_MODEL_CALLS = 5;
export const ONBOARDING_SESSION_WINDOW_SECONDS = 24 * 60 * 60;
export const onboardingCallBudgetRemaining = (callsUsedSoFar: number): boolean =>
  Number.isFinite(callsUsedSoFar) && callsUsedSoFar < ONBOARDING_MAX_MODEL_CALLS;
