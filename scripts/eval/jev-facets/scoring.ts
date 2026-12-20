import { FACET_THRESHOLDS, NOT_HUMAN_FOOD_THRESHOLDS, PORTION_LEVEL_THRESHOLDS } from "@/lib/foods/facet-thresholds";
import type { Facet } from "@/lib/foods/facets";
import { ratio, roundTo } from "../_shared";
import { score } from "./cache";
import { GENERATED_HEADER, PORTION_LEVELS, type ActionThresholds, type EvalCase, type JudgmentsCache,
  type Matrix, type Observation, type Pair, type Split } from "./types";

export { ratio };
const r3 = (v: number) => roundTo(v, 3);
const add = (out: Record<string, Observation[]>, key: string, id: string, split: Split, truth: boolean, p: number) => {
  if (!Number.isFinite(p)) throw new Error(`Missing probability for ${id} ${key}`);
  (out[key] ??= []).push({ id, split, truth, p });
};

export function observations(
  cases: Record<Split, EvalCase[]>, cache: JudgmentsCache, facets: readonly Facet[],
): Record<string, Observation[]> {
  const out: Record<string, Observation[]> = {};
  for (const [split, items] of Object.entries(cases) as [Split, EvalCase[]][]) for (const item of items) {
    if (item.operationalCase) continue;
    for (const f of facets) {
      const truth = item.labels.present.includes(f);
      if (truth || item.labels.confusableAbsent?.includes(f)) add(out, f, item.id, split, truth, score(cache, item.id, f));
    }
    add(out, "not_human_food", item.id, split, item.labels.notHumanFood, score(cache, item.id, "not_human_food"));
    if (item.labels.portionLevel) PORTION_LEVELS.forEach((lvl, i) =>
      add(out, `portion:${lvl}`, item.id, split, item.labels.portionLevel === lvl, score(cache, item.id, "portion_level", i)));
  }
  return out;
}
export function matrix(rows: Observation[], pair: Pair): Matrix {
  const out: Matrix = { tp: 0, fp: 0, tn: 0, fn: 0, up: 0, un: 0 };
  for (const r of rows) out[r.p >= pair.present ? (r.truth ? "tp" : "fp") : r.p <= pair.absent ? (r.truth ? "fn" : "tn")
    : r.truth ? "up" : "un"]++;
  return out;
}
export const rates = (m: Matrix) => ({
  precision: ratio(m.tp, m.tp + m.fp), recall: ratio(m.tp, m.tp + m.fn + m.up),
  fpr: ratio(m.fp, m.fp + m.tn + m.un),
  coverage: ratio(m.tp + m.fp + m.tn + m.fn, m.tp + m.fp + m.tn + m.fn + m.up + m.un),
});
function choose(rows: Observation[], maxFpr: number, maxFalseAbsent: number): Pair {
  const vals = [...new Set([0, 1, ...rows.map((r) => r3(Math.min(1, r.p + 0.001)))])].sort((a, b) => a - b);
  const high = vals.map((present) => ({ present, r: rates(matrix(rows, { present, absent: -1 })) }))
    .filter(({ r }) => r.fpr <= maxFpr).sort((a, b) => b.r.recall - a.r.recall || a.present - b.present)[0]?.present ?? 1;
  const pos = rows.filter((r) => r.truth).length;
  const low = vals.filter((absent) => absent < high).map((absent) => ({
    absent, falseAbsent: ratio(rows.filter((r) => r.truth && r.p <= absent).length, pos),
    trueAbsent: rows.filter((r) => !r.truth && r.p <= absent).length,
  })).filter((x) => x.falseAbsent <= maxFalseAbsent)
    .sort((a, b) => b.trueAbsent - a.trueAbsent || b.absent - a.absent)[0]?.absent ?? 0;
  return { present: r3(high), absent: r3(low) };
}
export const deriveThresholds = (observed: Record<string, Observation[]>): Record<string, ActionThresholds> =>
  Object.fromEntries(Object.entries(observed).map(([k, rows]) => {
    const dev = rows.filter((r) => r.split === "dev");
    return [k, { mark: choose(dev, 0.1, 0.1), exclude: choose(dev, 0, 0.02) }];
  }));
export const frozenThresholds = (): Record<string, ActionThresholds> => ({
  ...FACET_THRESHOLDS, not_human_food: NOT_HUMAN_FOOD_THRESHOLDS,
  ...Object.fromEntries(PORTION_LEVELS.map((l) => [
    `portion:${l}`, { mark: PORTION_LEVEL_THRESHOLDS[l].warn, exclude: PORTION_LEVEL_THRESHOLDS[l].exclude }])),
});
export function tsSource(facets: readonly Facet[], thresholds: Record<string, ActionThresholds>, model: string): string {
  const facetMap = Object.fromEntries(facets.map((f) => [f, thresholds[f]]));
  const portionMap = Object.fromEntries(PORTION_LEVELS.map((l) => [
    l, { warn: thresholds[`portion:${l}`].mark, exclude: thresholds[`portion:${l}`].exclude }]));
  const j = (v: unknown) => {
    const entries = Object.entries(v as Record<string, unknown>);
    if (entries.every(([, val]) => val && typeof val === "object" && !Array.isArray(val))) {
      const lines = entries.map(([k, val]) => `  ${JSON.stringify(k)}: ${JSON.stringify(val)}`);
      return `{\n${lines.join(",\n")},\n}`;
    }
    return JSON.stringify(v, null, 2);
  };
  return `${GENERATED_HEADER}\nimport type { Facet } from "@/lib/foods/facets";\n\n`
    + `export const FACET_THRESHOLD_RUBRIC_VERSION = 1;\nexport const FACET_THRESHOLD_MODEL = ${JSON.stringify(model)};\n`
    + `export const FACET_THRESHOLD_DATE = "2026-09-20";\n\n`
    + "export type ProbabilityBand = { readonly present: number; readonly absent: number };\n"
    + "export type FacetActionThresholds = { readonly mark: ProbabilityBand; readonly exclude: ProbabilityBand };\n\n"
    + `export const FACET_THRESHOLDS = ${j(facetMap)} as const satisfies Record<Facet, FacetActionThresholds>;\n\n`
    + `export const NOT_HUMAN_FOOD_THRESHOLDS = ${j(thresholds.not_human_food)} as const satisfies FacetActionThresholds;\n\n`
    + `export const PORTION_LEVEL_THRESHOLDS = ${j(portionMap)} as const;\n`;
}
