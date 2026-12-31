/** The parts of a posted recipe that the form, the card and the server read in the same way. */
export type RecipeCredit = { name: string; url?: string | null };
export const MAX_SERVINGS = 50, MAX_STEPS = 25, MAX_STEP_CHARS = 400;

/** The ingredients of a post are for this many servings. A post from before servings were asked is for one. */
export const servingsOf = (recipe: { servings?: number | null } | null | undefined): number => {
  const n = recipe?.servings;
  return typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= MAX_SERVINGS ? n : 1;
};

/** The site of a credit link, or null for anything but a plain https page: the card shows the site beside the name. */
export function creditSite(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === "https:" && !u.username && !u.password && /\.(xn--)?[a-z][a-z0-9-]*$/.test(u.hostname) ? u.hostname.replace(/^www\./, "") : null;
  } catch { return null; }
}

/** One step a line. A number or a dash that was typed or pasted in front goes, because the card counts the steps itself. */
export const stepsFromText = (text: string): string[] =>
  text.split(/\r?\n/).map((line) => line.trim().replace(/^(?:(?:step\s*)?\d{1,2}[.):]|[-*•–])\s+/i, "").trim()).filter(Boolean);
