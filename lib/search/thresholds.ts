/** Generated auto-resolve thresholds matching CALIBRATION_FALLBACK (do not hand-edit values). */
export type AutoResolveThreshold = { minScore: number; minMargin: number };

export const AUTO_RESOLVE: Record<"branded" | "generic", AutoResolveThreshold> = {
  branded: { minScore: 0.95, minMargin: 0.3 },
  generic: { minScore: 0.95, minMargin: 0.3 },
};

export function shouldAutoResolve(hits: { score: number }[], cls: "branded" | "generic"): boolean {
  if (hits.length < 2) return false;
  const t = AUTO_RESOLVE[cls];
  return hits[0].score >= t.minScore && hits[0].score - hits[1].score >= t.minMargin;
}
