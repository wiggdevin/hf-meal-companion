import { AUTO_RESOLVE, shouldAutoResolve } from "@/lib/search/thresholds";

/** Capture confidence floor (applied on top of eval thresholds). */
export const CAPTURE_AUTO_RESOLVE = { minScore: 0.95, minMargin: 0.3 } as const;

export function captureAutoResolves(hits: { score: number }[], cls: keyof typeof AUTO_RESOLVE): boolean {
  if (!shouldAutoResolve(hits, cls)) return false;
  return hits[0].score >= CAPTURE_AUTO_RESOLVE.minScore
    && hits[0].score - hits[1].score >= CAPTURE_AUTO_RESOLVE.minMargin;
}
