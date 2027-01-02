import type { RecipeCandidate } from "@/lib/recipe-catalog/types";

export const QUICK_RECIPE_MINUTES = 20;
/** Rotate the leading recipe one place per calendar day, regardless of DST. Never relax a food rule for variety. */
export function quickRotation<T extends Pick<RecipeCandidate, "eligibility" | "totalMinutes" | "publicationState">>(
  recipes: readonly T[], date: string, checked: (r: T) => boolean,
): T[] {
  const quick = recipes.filter((r) => r.publicationState === "published" && r.eligibility?.status === "eligible" && r.eligibility.reasons?.length === 0
    && r.totalMinutes !== null && r.totalMinutes > 0 && r.totalMinutes <= QUICK_RECIPE_MINUTES && checked(r));
  if (quick.length < 2) return quick;
  const offset = Math.floor(Date.parse(date + "T00:00:00Z") / 86_400_000) % quick.length;
  return [...quick.slice(offset), ...quick.slice(0, offset)];
}
