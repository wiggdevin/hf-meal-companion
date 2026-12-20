/** Pure relevance metrics and threshold calibration for `scripts/search-eval.ts`. */
import { classifyQuery, parseQuery } from "./query";
import type { AutoResolveThreshold } from "./thresholds";
import type { CatalogSource, FoodSearchHit } from "@/lib/server/catalog";

export type LabelledQuery = { q: string; source: CatalogSource; sourceId: string; note?: string };
export type Runs = FoodSearchHit[][];
export type GateDecision = { pass: boolean; reasons: string[] };
export const TOP1_GATE = 0.82, TOP3_GATE = 0.95, MIN_PRECISION = 0.98;
export const CALIBRATION_FALLBACK: AutoResolveThreshold = { minScore: 0.95, minMargin: 0.3 };

const resolved = (l: LabelledQuery) => l.sourceId.length > 0;
const isCorrect = (l: LabelledQuery, h: FoodSearchHit | undefined) => h !== undefined && h.source === l.source && String(h.catalogFoodId) === l.sourceId;
export function gateDecision({ top1, top3 }: { top1: number; top3: number }): GateDecision {
  const reasons = [...(top1 < TOP1_GATE ? [`top-1 ${(top1 * 100).toFixed(1)} % below the gate`] : []), ...(top3 < TOP3_GATE ? [`top-3 ${(top3 * 100).toFixed(1)} % below the gate`] : [])];
  return { pass: reasons.length === 0, reasons };
}
export const resolveLabels = (labels: LabelledQuery[], byExternalId: Map<string, number>) =>
  labels.map((l) => ({ ...l, sourceId: byExternalId.has(`${l.source}:${l.sourceId}`) ? String(byExternalId.get(`${l.source}:${l.sourceId}`)) : "" }));

export function relevanceMetrics(labels: LabelledQuery[], runs: Runs) {
  if (labels.length !== runs.length) throw new Error("relevanceMetrics: one run per labelled query");
  const misses: LabelledQuery[] = [];
  let n = 0, t1 = 0, t3 = 0;
  for (let i = 0; i < labels.length; i += 1) {
    const l = labels[i];
    if (!resolved(l)) continue;
    n += 1;
    const at = (runs[i] ?? []).findIndex((h) => isCorrect(l, h));
    if (at === 0) t1 += 1;
    if (at >= 0 && at < 3) t3 += 1; else misses.push(l);
  }
  return { n, top1: n === 0 ? 0 : t1 / n, top3: n === 0 ? 0 : t3 / n, misses };
}
export function calibrate(labels: LabelledQuery[], runs: Runs): Record<"branded" | "generic", AutoResolveThreshold> {
  if (labels.length !== runs.length) throw new Error("calibrate: one run per labelled query");
  const out = { branded: { ...CALIBRATION_FALLBACK }, generic: { ...CALIBRATION_FALLBACK } }, points: AutoResolveThreshold[] = [];
  for (let s = 50; s <= 95; s += 1) for (let m = 0; m <= 30; m += 1) points.push({ minScore: s / 100, minMargin: m / 100 });
  points.sort((a, b) => a.minScore + a.minMargin - (b.minScore + b.minMargin) || a.minScore - b.minScore || a.minMargin - b.minMargin);
  for (const cls of ["branded", "generic"] as const) {
    const rows = labels.map((l, i) => ({ l, hits: runs[i] ?? [] })).filter((r) => resolved(r.l) && classifyQuery(parseQuery(r.l.q)) === cls && r.hits.length >= 2);
    for (const t of points) {
      let auto = 0, correct = 0;
      for (const { l, hits } of rows) if (hits[0].score >= t.minScore && hits[0].score - hits[1].score >= t.minMargin) { auto += 1; if (isCorrect(l, hits[0])) correct += 1; }
      if (auto > 0 && correct / auto >= MIN_PRECISION) { out[cls] = t; break; }
    }
  }
  return out;
}
