// Orders candidate anchor proteins by meal-type suitability, one per family before repeats.
import { anchorSuitability, familyKey } from "@/lib/coach/meal-pairings";
import type { MealType } from "@/lib/coach/meal-type";
import { refusedBy, splitWish } from "@/lib/coach/wish-negation";

export function orderAnchors(anchors: readonly string[], type: MealType, wish: string | null | undefined, untimed = false): string[] {
  const refused = splitWish(wish).negated;
  const rated = anchors.filter((name) => !refusedBy(name, refused))
    .map((name, index) => ({ name, index, suit: anchorSuitability(name, type, wish, untimed), family: familyKey(name) }));
  const sorted = (rated.some((r) => r.suit > 0) ? rated.filter((r) => r.suit > 0) : rated)
    .sort((a, b) => b.suit - a.suit || a.index - b.index);
  const firsts: typeof sorted = [], repeats: typeof sorted = [], seen = new Set<string>();
  for (const row of sorted) { (seen.has(row.family) ? repeats : firsts).push(row); seen.add(row.family); }
  return [...firsts, ...repeats].map((r) => r.name);
}

export function familyRotation(ordered: readonly string[]): Map<string, number> {
  const rank = new Map<string, number>();
  for (const name of ordered) { const family = familyKey(name); if (!rank.has(family)) rank.set(family, rank.size); }
  return rank;
}
