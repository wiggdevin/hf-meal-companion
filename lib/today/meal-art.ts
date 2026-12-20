/** Selects illustrative meal-card art from actual ingredient names (or title) and returns aspect ratio. */
import { MEAL_ART_RULES, photoFits } from "./meal-art-rules";

const MEAL_ART_ASPECT: Record<string, number> = {
  "/meal-art/scallops.webp": 1100 / 1650,
  "/meal-art/chicken.webp": 1100 / 733,
  "/meal-art/shake.webp": 1100 / 733,
  "/meal-art/yogurt.webp": 600 / 900,
};

export function illustrativeMealImage(name: string, items: readonly { name: string }[]): string | null {
  const words = (items.length > 0 ? items.map((item) => item.name).join(" ") : name).toLowerCase();
  return words.trim() ? MEAL_ART_RULES.find((rule) => photoFits(rule, words))?.image ?? null : null;
}

export const mealArtAspect = (src: string) => MEAL_ART_ASPECT[src] ?? 1100 / 1467;
