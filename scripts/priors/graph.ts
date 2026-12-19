/** Builds the typed substitute graph from licence-safe taxonomy, nutrient and recipe-context signals. */
import type { UniverseItem } from "@/lib/foods/universe/derive";
import {
  MAX_NEIGHBOURS, SUBSTITUTE_WEIGHTS, substituteScore, type SubstituteEdge, type SubstituteGraph, type SubstituteTerm,
} from "@/lib/foods/universe/substitutes";
import { mean, roundTo, sum } from "@/scripts/priors/artifact-io";
import type { Context } from "@/scripts/priors/context";
import type { Expansion } from "@/scripts/priors/crosswalk";

export const GRAPH_VERSION = "sub-1.1.0", MIN_SUB = 0.2, REPRESENTATIVE_SHARE = 0.8;
export const ABSENT_TERMS: SubstituteTerm[] = ["like", "comp"];
export const TERM_SOURCES: Partial<Record<SubstituteTerm, string[]>> = {
  tax: ["fndds-2021-2023", "fdc-sr-legacy"], nutr: ["fdc-sr-legacy"], ctx: ["fndds-2021-2023"],
};
export function representativeCodes(codes: readonly string[], expand: (code: string) => Expansion): Map<string, string> {
  const best = new Map<string, { code: string; share: number }>();
  for (const code of [...codes].sort()) for (const [k, share] of expand(code).shares) {
    if (share >= REPRESENTATIVE_SHARE && (!best.get(k) || share > best.get(k)!.share + 1e-12)) best.set(k, { code, share });
  }
  return new Map([...best].map(([k, v]) => [k, v.code]));
}
const sharedDigits = (a: string | undefined, b: string | undefined) => {
  let d = 0;
  if (a && b) while (d < 4 && a[d] === b[d]) d += 1;
  return d;
};
function standardised(items: readonly UniverseItem[], nutrients: ReadonlyMap<string, number[]>): Map<string, number[]> {
  const vecs = items.map((i) => (nutrients.get(String(i.entry.fdcId)) ?? []).map((v) => Math.log1p(Math.max(0, v))));
  const means = Array.from({ length: Math.max(0, ...vecs.map((v) => v.length)) }, (_, j) => mean(vecs.map((v) => v[j] ?? 0)));
  const sds = means.map((m, j) => Math.sqrt(mean(vecs.map((v) => ((v[j] ?? 0) - m) ** 2))) || 1);
  return new Map(items.map((i, idx) => [i.entry.id, vecs[idx].length ? means.map((m, j) => ((vecs[idx][j] ?? 0) - m) / sds[j]) : []]));
}
const cosine = (a: readonly number[], b: readonly number[]) => {
  const n = Math.min(a.length, b.length), na = sum(a.slice(0, n).map((v) => v * v)), nb = sum(b.slice(0, n).map((v) => v * v));
  return na && nb ? sum(a.slice(0, n).map((v, j) => v * b[j])) / Math.sqrt(na * nb) : 0;
};
export function buildSubstituteGraph(items: readonly UniverseItem[], nutrients: ReadonlyMap<string, number[]>,
  rep: ReadonlyMap<string, string>, context: Pick<Context, "ctx">): SubstituteGraph {
  const profiles = standardised(items, nutrients), edges: SubstituteEdge[] = [];
  const sorted = [...items].sort((a, b) => a.entry.id.localeCompare(b.entry.id));
  for (const item of sorted) {
    const cands: SubstituteEdge[] = [];
    for (const other of sorted) {
      if (other === item || !other.parts.some((p) => item.parts.includes(p))) continue;
      const same = item.row.srCategory && item.row.srCategory === other.row.srCategory ? 0.5 : 0;
      const tax = roundTo(same + 0.5 * (sharedDigits(rep.get(item.entry.id), rep.get(other.entry.id)) / 4), 3);
      const nutr = roundTo(Math.max(0, cosine(profiles.get(item.entry.id)!, profiles.get(other.entry.id)!)), 3);
      const ctx = context.ctx(item.entry.id, other.entry.id), sub = substituteScore({ tax, nutr, ctx });
      if (sub >= MIN_SUB) cands.push({ from: item.entry.id, to: other.entry.id, sub, tax, nutr, ...(ctx > 0 ? { ctx } : {}) });
    }
    edges.push(...cands.sort((a, b) => b.sub - a.sub || a.to.localeCompare(b.to)).slice(0, MAX_NEIGHBOURS));
  }
  return { type: "substitute", version: GRAPH_VERSION, weights: SUBSTITUTE_WEIGHTS, absent: ABSENT_TERMS, edges };
}
