/**
 * The banned-category marks for evaluatePolicy (lib/policy/constraints.ts). Fail closed: a banned
 * category is `present` when the food's category evidence (or, with none, its name) names it,
 * and stays `unknown` when there is no category evidence and the food is not a plain whole food.
 * A banned key outside POLICY_CATEGORY_KEYS (only the API, not the app, can store one) can be
 * found present in curated evidence but never ruled out, so it is `unknown` otherwise (audit AI-9).
 * Pure. No I/O.
 */
import { POLICY_CATEGORY_KEYS } from "@/lib/catalog/category-map";
import type { PolicyEvidence, PolicyMark } from "@/lib/policy/constraints";
import { classifyWholeFood, clearanceNameOf, nameCategories } from "@/lib/policy/whole-foods";

/**
 * `present` holds the named banned categories; `open` holds the `unknown` marks, if any. The
 * caller pushes `open` after every other category-source mark so a specific reason stays first.
 */
export function categoryMarks(
  bannedCategories: readonly string[], e: PolicyEvidence,
): { present: PolicyMark[]; open: PolicyMark[] } {
  const configured = new Set(bannedCategories.map(normalize).filter(Boolean));
  const present: PolicyMark[] = [];
  for (const raw of e.category ?? nameCategories(e.foodName)?.map(normalize) ?? []) {
    if (configured.has(normalize(raw))) present.push({ facet: raw, source: "category", outcome: "present" });
  }
  const known: ReadonlySet<string> = new Set(POLICY_CATEGORY_KEYS);
  const found = new Set(present.map((mark) => normalize(mark.facet)));
  const banned = [...configured].filter((key) => known.has(key));
  const unjudgeable: PolicyMark[] = [...configured].filter((key) => !known.has(key) && !found.has(key))
    .map((key) => ({ facet: key, source: "category", outcome: "unknown" }));
  // With no category evidence the name can rule a banned category out only for a plain whole food
  // ("Banana"); any other name that reads as none ("Gummy Bears") leaves the ban unknown.
  const open: PolicyMark[] = e.category === null && banned.length > 0 && present.length === 0
    && !plainWholeFood(e)
    ? [{ facet: "banned_categories", source: "category", outcome: "unknown" }] : [];
  return { present, open: [...unjudgeable, ...open] };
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
