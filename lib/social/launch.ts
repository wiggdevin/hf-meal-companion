/** Free-text comments and DMs stay off until 07b moderation ops pass gate review. */
export function socialFreeTextEnabled(): boolean {
  return process.env.JADOS_SOCIAL_FREE_TEXT === "on";
}
