/** Pure substitute similarity graph (`sub = 0.40·tax + 0.25·nutr + 0.15·ctx + 0.15·like + 0.05·comp`). */
export const SUBSTITUTE_WEIGHTS = { tax: 0.4, nutr: 0.25, ctx: 0.15, like: 0.15, comp: 0.05 } as const;
export type SubstituteTerm = keyof typeof SUBSTITUTE_WEIGHTS;
export const SUBSTITUTE_TERMS = Object.keys(SUBSTITUTE_WEIGHTS) as SubstituteTerm[];
export const MAX_NEIGHBOURS = 8;

export type SubstituteEdge = { from: string; to: string; sub: number } & Partial<Record<SubstituteTerm, number>>;
export type SubstituteGraph = {
  type: "substitute"; version: string; weights: typeof SUBSTITUTE_WEIGHTS; absent: SubstituteTerm[]; edges: SubstituteEdge[];
};

export const substituteScore = (terms: Partial<Record<SubstituteTerm, number>>): number =>
  Math.round(SUBSTITUTE_TERMS.reduce((sum, term) => sum + SUBSTITUTE_WEIGHTS[term] * (terms[term] ?? 0), 0) * 1000) / 1000;

export const neighboursOf = (graph: SubstituteGraph, key: string): SubstituteEdge[] =>
  graph.edges.filter((edge) => edge.from === key).sort((a, b) => b.sub - a.sub || a.to.localeCompare(b.to));
