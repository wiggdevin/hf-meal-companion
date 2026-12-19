/** Pure soft-rule scoring for ranking (never blocks or imports evaluatePolicy). */
import type { NutrientCode } from "@/lib/nutrients/codes";
import type { FacetOutcome } from "@/lib/policy/facet-rules";
import type { ProfileInstance, RuleStrength } from "@/lib/policy/profiles/types";

export type RankReason = { profileId: string; facet: string; strength: RuleStrength; weight: number };
export type RankResult = { score: number; reasons: readonly RankReason[] };
const WEIGHTS: Partial<Record<RuleStrength, number>> = { avoid: -5, limit: -2, sometimes: -0.5, prefer: 3 };

export function rankFoods(
  profileInstances: readonly ProfileInstance[],
  facets: Readonly<Partial<Record<string, FacetOutcome>>>,
  _nutrients?: Readonly<Partial<Record<NutrientCode, number>>>,
): RankResult {
  const reasons: RankReason[] = [];
  let score = 0;
  for (const inst of profileInstances) {
    for (const rule of inst.rules) {
      const weight = rule.confirmation === "confirmed" && rule.strength !== "never" ? WEIGHTS[rule.strength] : undefined;
      if (weight === undefined || facets[rule.facet] !== "present") continue;
      score += weight;
      reasons.push({ profileId: inst.profileId, facet: rule.facet, strength: rule.strength, weight });
    }
  }
  return { score, reasons };
}
