/**
 * JADOS Social 07b launch restriction gate.
 *
 * Free-text comments and direct messages remain launch-restricted by default until 07b
 * moderation staffing, recipient opt-in, volume caps, and cooldowns pass gate review.
 * Only an explicit `JADOS_SOCIAL_FREE_TEXT="on"` enables them.
 */
export function socialFreeTextEnabled(): boolean {
  return process.env.JADOS_SOCIAL_FREE_TEXT === "on";
}
