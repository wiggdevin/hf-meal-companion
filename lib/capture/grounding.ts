import type { PolicyVerdict } from "@/lib/policy/constraints";
import { captureAutoResolves } from "@/lib/capture/auto-resolve-gate";

export type ScoredHit = {
  catalogFoodId: number; revisionId: number; description: string; brand: string | null; score: number;
  policy?: PolicyVerdict;
};

export const pickCandidate = (hits: ScoredHit[], cls: "branded" | "generic") =>
  hits.length === 0 ? null : { hit: hits[0], autoResolved: captureAutoResolves(hits, cls) };

export const topAlternatives = (hits: ScoredHit[], limit = 3): ScoredHit[] => hits.slice(0, limit);
