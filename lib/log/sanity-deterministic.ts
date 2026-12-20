import type { SanityDraft, SanityResult, SanityWarning } from "@/lib/log/sanity-types";

const finite = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;

/** Pure per-serving sanity checks safe for client graphs and pre-persistence calls. */
export function deterministicSanity(draft: SanityDraft): SanityResult {
  const { gramsPerServing, kcalPerServing } = draft.amounts;
  const warnings: SanityWarning[] = [];
  if (finite(gramsPerServing) && gramsPerServing < 2) warnings.push({ itemId: draft.itemId, kind: "portion", level: "tiny", message: "This serving is under 2 g." });
  if (finite(gramsPerServing) && gramsPerServing >= 2_000) warnings.push({ itemId: draft.itemId, kind: "portion", level: "implausible", message: "This serving is 2,000 g or more." });
  if (finite(kcalPerServing) && kcalPerServing >= 3_000) warnings.push({ itemId: draft.itemId, kind: "portion", level: "implausible", message: "This serving is 3,000 kcal or more." });
  return { sanityStatus: warnings.length > 0 ? "warn" : "pending", warnings };
}
