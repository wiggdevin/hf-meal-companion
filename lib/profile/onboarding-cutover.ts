export const ONBOARDING_CUTOVER = "2026-09-19T18:20:00Z";
export function openedAfterCutover(firstOpenedAt: unknown): boolean {
  if (typeof firstOpenedAt !== "string") return false;
  const openedAt = Date.parse(firstOpenedAt);
  return Number.isFinite(openedAt) && openedAt > Date.parse(ONBOARDING_CUTOVER);
}
