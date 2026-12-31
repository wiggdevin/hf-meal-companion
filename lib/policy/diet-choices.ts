/** One food against the diet choices of the setup, for the words of the coach. A choice names a food off it, or leaves it open; it never clears one. */
import { categoryMarks } from "@/lib/policy/category-marks";
import { resolvePolicyVerdict } from "@/lib/policy/constraints";
import type { DietEvidence } from "@/lib/policy/diet-evidence";
import type { PolicyPreferenceFlag } from "@/lib/policy/facet-rules";
import { preferenceMarks } from "@/lib/policy/preference-marks";

const LOW_FODMAP_GROUPS = ["onion_garlic", "beans"];
/**
 * `reason`: why the food is off a choice, or `null` when nothing can tell. No finding means that no choice speaks against it.
 * Only low FODMAP leaves a food open here: the account rules of the other choices do that already, and this one has no account rule.
 */
export function dietChoiceFinding(flags: readonly PolicyPreferenceFlag[], e: DietEvidence): { reason: string | null } | null {
  if (!flags.length) return null;
  const groups = flags.includes("low_fodmap") ? categoryMarks(LOW_FODMAP_GROUPS, { ...e, foodRefId: null, onEatsList: false, onAvoidList: false,
    allergenTags: null, category: e.category ? [...e.category] : null }) : { present: [], open: [] };
  const off = [...preferenceMarks(flags, new Set(), e).filter((mark) => mark.outcome === "present"), ...groups.present];
  if (off.length) return { reason: resolvePolicyVerdict(off).reason ?? null };
  return groups.open.length ? { reason: null } : null;
}
