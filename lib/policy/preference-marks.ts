/** Deterministic preference-flag marks for evaluatePolicy (no Jev facet reads). */
import { listedForLowFodmap } from "@/lib/policy/category-marks";
import { dietFacetOutcome, facetHeld, type DietEvidence } from "@/lib/policy/diet-evidence";
import { FACET_RULES, type FacetOutcome, type PolicyPreferenceFlag } from "@/lib/policy/facet-rules";
import { namesHighFodmapFruit } from "@/lib/policy/fodmap-fruit";

export type PreferenceMark = { facet: string; source: "ingredient" | "category"; outcome: FacetOutcome };
const normalize = (v: string) => v.toLowerCase().trim();
export function preferenceMarks(
  flags: readonly PolicyPreferenceFlag[], verified: ReadonlySet<PolicyPreferenceFlag>, e: DietEvidence,
): PreferenceMark[] {
  const tags = e.allergenTags?.map(normalize) ?? null;
  // Only stored categories can clear: name-derived lists are for bans.
  const categories = e.category?.map(normalize) ?? null;
  const marks: PreferenceMark[] = [];
  for (const flag of flags) {
    const isVerified = verified.has(flag);
    // A fruit can only hold: no stored category or other evidence clears it.
    if (flag === "low_fodmap" && namesHighFodmapFruit(e)) marks.push({ facet: "high_fodmap_fruit", source: "ingredient", outcome: "present" });
    for (const rule of FACET_RULES[flag]) {
      const certified = isVerified && rule.requiresVerification === true && !facetHeld(rule.facet, e);
      const det = rule.deterministic;
      if (det?.source === "category") {
        marks.push({
          facet: rule.facet, source: "category",
          outcome: categories?.some((item) => det.keys.map(normalize).includes(item))
            || listedForLowFodmap(rule.facet as "onion_garlic" | "beans", e) ? "present"
            : categories === null ? "unknown" : "absent",
        });
        continue;
      }
      if (det && tags !== null && tags.some((item) => det.keys.map(normalize).includes(item))) {
        marks.push({ facet: rule.facet, source: "ingredient", outcome: "present" });
        continue;
      }
      const derived = dietFacetOutcome(rule.facet, e);
      if (derived !== "unknown") marks.push({ facet: rule.facet, source: "ingredient", outcome: derived });
      else if (!certified) marks.push({ facet: rule.facet, source: "ingredient", outcome: "unknown" });
      if (certified) marks.push({ facet: rule.facet, source: "ingredient", outcome: "absent" });
    }
    const needsCert = FACET_RULES[flag].some((r) => r.requiresVerification);
    if (needsCert && !isVerified && !FACET_RULES[flag].some((r) => marks.some((m) => m.facet === r.facet && m.outcome === "present"))) {
      marks.push({ facet: flag, source: "ingredient", outcome: "unknown" });
    }
  }
  return marks;
}
