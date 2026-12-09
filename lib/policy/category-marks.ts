/**
 * The banned-category marks for evaluatePolicy (lib/policy/constraints.ts). Fail closed: a banned
 * category is `present` when the food's category evidence (or, with none, its name) names it,
 * and stays `unknown` when there is no category evidence and the food is not a plain whole food.
 * Pure. No I/O.
 */
import type { PolicyEvidence, PolicyMark } from "@/lib/policy/constraints";
import { classifyWholeFood, clearanceNameOf, nameCategories } from "@/lib/policy/whole-foods";

/**
 * `present` holds the named banned categories; `open` holds the one `unknown` mark, if any. The
 * caller pushes `open` after every other category-source mark so a specific reason stays first.
 */
export function categoryMarks(
  bannedCategories: readonly string[], e: PolicyEvidence,
): { present: PolicyMark[]; open: PolicyMark[] } {
  const banned = new Set(bannedCategories.map(normalize).filter(Boolean));
  const present: PolicyMark[] = [];
  for (const raw of e.category ?? nameCategories(e.foodName)?.map(normalize) ?? []) {
    if (banned.has(normalize(raw))) present.push({ facet: raw, source: "category", outcome: "present" });
  }
  // With no category evidence the name can rule a banned category out only for a plain whole food
  // ("Banana"); any other name that reads as none ("Gummy Bears") leaves the ban unknown.
  const open: PolicyMark[] = e.category === null && banned.size > 0 && present.length === 0
    && !plainWholeFood(e)
    ? [{ facet: "banned_categories", source: "category", outcome: "unknown" }] : [];
  return { present, open };
}

function plainWholeFood(e: PolicyEvidence): ReturnType<typeof classifyWholeFood> {
  return classifyWholeFood({
    foodName: clearanceNameOf(e), brand: e.foodBrand, ingredientsText: e.ingredientsText,
    packaged: e.packaged,
  });
}

function normalize(value: string): string {
  return value.toLowerCase().trim();
}
