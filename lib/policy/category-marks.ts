/** Banned-category marks for evaluatePolicy (fail closed when category evidence is absent). */
import { POLICY_CATEGORY_KEYS } from "@/lib/catalog/category-map";
import type { PolicyEvidence, PolicyMark } from "@/lib/policy/constraints";
import { classifyWholeFood, clearanceNameOf, nameCategories } from "@/lib/policy/whole-foods";

const normalize = (v: string) => v.toLowerCase().trim();
export function categoryMarks(
  bannedCategories: readonly string[], e: PolicyEvidence,
): { present: PolicyMark[]; open: PolicyMark[] } {
  const configured = new Set(bannedCategories.map(normalize).filter(Boolean));
  const present: PolicyMark[] = [];
  for (const raw of e.category ?? nameCategories(e.foodName)?.map(normalize) ?? []) {
    if (configured.has(normalize(raw))) present.push({ facet: raw, source: "category", outcome: "present" });
  }
  const known: ReadonlySet<string> = new Set(POLICY_CATEGORY_KEYS);
  const found = new Set(present.map((m) => normalize(m.facet)));
  const banned = [...configured].filter((k) => known.has(k));
  const unjudgeable: PolicyMark[] = [...configured].filter((k) => !known.has(k) && !found.has(k))
    .map((k) => ({ facet: k, source: "category", outcome: "unknown" }));
  const plain = classifyWholeFood({
    foodName: clearanceNameOf(e), brand: e.foodBrand, ingredientsText: e.ingredientsText, packaged: e.packaged,
  });
  const open: PolicyMark[] = e.category === null && banned.length > 0 && present.length === 0 && !plain
    ? [{ facet: "banned_categories", source: "category", outcome: "unknown" }] : [];
  return { present, open: [...unjudgeable, ...open] };
}
