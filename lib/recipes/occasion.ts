import type { Occasion } from "@/lib/meals/occasion";
import { parseOccasionPhrase, type MealWord } from "@/lib/meals/occasion-phrase";

export type { MealWord } from "@/lib/meals/occasion-phrase";

const TAG_OCCASION: Readonly<Record<string, MealWord>> = {
  breakfast: "breakfast", brunch: "breakfast", lunch: "lunch",
  dinner: "dinner", supper: "dinner", snack: "snack", snacks: "snack",
};

export const wishOccasion = (text: string | null | undefined): MealWord | null =>
  parseOccasionPhrase(text).occasion;

export function recipeOccasions(recipe: { dishTags: readonly string[] }): Set<MealWord> {
  const found = new Set<MealWord>();
  for (const tag of recipe.dishTags) {
    const occasion = TAG_OCCASION[tag.trim().toLowerCase()];
    if (occasion) found.add(occasion);
  }
  return found;
}

/** 1 exact tag match, 0.5 savoury-main overlap, 0.25 untagged, 0 mismatched meal tags. */
export function occasionFit(recipe: { dishTags: readonly string[] }, occasion: Occasion): number {
  const tags = recipeOccasions(recipe);
  if (!tags.size) return 0.25;
  if (occasion !== "other" && tags.has(occasion)) return 1;
  return (occasion === "lunch" || occasion === "dinner" || occasion === "other")
    && (tags.has("lunch") || tags.has("dinner")) ? 0.5 : 0;
}
