/** Calibrated Jev facet rung below curated in the occasion evidence ladder (lifts only neutral). Pure. */
import type { Scored } from "@/lib/meals/affinity";
import type { Occasion } from "@/lib/meals/occasion";

const NEUTRAL = 0.5;
export const FACET_SCORE_MIN = 0.6;
export const FACET_SCORE_MAX = 0.85;
const UNCERTAIN_MARGIN = 0.15;
export const FACET_PROMOTE_FLOOR = NEUTRAL + UNCERTAIN_MARGIN;

export function facetOccasionScore(p: number | null | undefined, threshold: number): number | null {
  if (typeof p !== "number" || !Number.isFinite(p) || p < 0 || p > 1) return null;
  if (!Number.isFinite(threshold) || threshold <= 0 || threshold >= 1) return null;
  const floor = Math.max(threshold, FACET_PROMOTE_FLOOR);
  if (p < floor) return null;
  return Math.round((FACET_SCORE_MIN + (FACET_SCORE_MAX - FACET_SCORE_MIN) * ((p - floor) / (1 - floor))) * 1000) / 1000;
}

export function withFacetPrior(
  prior: Scored, facetScore: number | null | undefined, occasion: Occasion, untimed = false,
): Scored {
  if (prior.source !== "neutral" || untimed || occasion === "other") return prior;
  if (typeof facetScore !== "number" || !Number.isFinite(facetScore)) return prior;
  const score = Math.min(FACET_SCORE_MAX, Math.max(NEUTRAL, facetScore));
  return score > NEUTRAL ? { score, source: "facets" } : prior;
}
