/** Strict allowlist schemas for W1b population prior, substitute graph, and manifest artifacts. */
import { z } from "zod";
import { GRAPH_FILE, MIN_EFFECTIVE_N, NHANES_RULING_PATH, PRIOR_COHORTS, PRIOR_FILE, type PriorRow } from "@/lib/foods/universe/prior";
import { MAX_NEIGHBOURS, SUBSTITUTE_TERMS, type SubstituteGraph, type SubstituteTerm } from "@/lib/foods/universe/substitutes";

const hex64 = z.string().regex(/^[0-9a-f]{64}$/), count = z.number().int().nonnegative(), unit = z.number().min(0).max(1);
const cohort = z.string().refine((v) => PRIOR_COHORTS.includes(v), "not a cohort");
const term = z.enum(SUBSTITUTE_TERMS as [SubstituteTerm, ...SubstituteTerm[]]);

export const PriorRowSchema = z.strictObject({ cohort, food_key: z.string().min(1), rate: z.number().gt(0).lt(1), n_eff: z.number().int().min(MIN_EFFECTIVE_N) });
export const PriorTableSchema = z.array(PriorRowSchema);
export const SubstituteEdgeSchema = z.strictObject({ from: z.string().min(1), to: z.string().min(1), sub: unit, tax: unit.optional(), nutr: unit.optional(), ctx: unit.optional(), like: unit.optional(), comp: unit.optional() });
export const SubstituteGraphSchema = z.strictObject({
  type: z.literal("substitute"), version: z.string().min(1),
  weights: z.strictObject({ tax: z.number(), nutr: z.number(), ctx: z.number(), like: z.number(), comp: z.number() }),
  absent: z.array(term), edges: z.array(SubstituteEdgeSchema),
});
const termSource = z.strictObject({ sources: z.array(z.string().min(1)).min(1), licences: z.array(z.string().min(1)).min(1) });
export const NhanesSummarySchema = z.strictObject({
  population: z.literal("U.S. adults 18 and over"),
  coefficients: z.strictObject({
    gramsThreshold: z.number(), minEffectiveN: z.literal(MIN_EFFECTIVE_N), rootPrior: z.string(), shrinkage: z.number(),
    shrinkageGrid: z.array(z.number()), shrinkageByFold: z.array(z.number()), pooling: z.string(),
    cohorts: z.enum(["national only", "national and sex by age"]), sexAgeEnabled: z.boolean(), sexAgeDisabledBecause: z.array(z.string()),
  }),
  mapping: z.strictObject({
    coverageAllGrams: unit, coverageFoodGrams: unit, byRelease: z.strictObject({ "2017-2020": unit, "2021-2023": unit }),
    mappedKeys: count, universeKeys: count, rankedKeys: count, matches: z.strictObject({ exact: unit, family: unit, loose: unit }),
  }),
  effectiveCounts: z.record(cohort, z.strictObject({ cells: count, min: count, median: count, max: count })),
  calibration: z.strictObject({ model: z.enum(["national_pooled", "sexage_pooled"]), holdout: z.literal("cluster"), brier: unit, ece: unit, eceDecile: unit }),
  reports: z.strictObject({ holdout: z.string(), fairness: z.string(), crosswalk: z.string() }), fairnessAuditPass: z.boolean(),
});
export const ManifestSchema = z.strictObject({
  schema: z.literal(3), metricsVersion: z.literal(2), artifactHash: hex64, coefficientVersion: z.string(),
  ruling: z.strictObject({ path: z.literal(NHANES_RULING_PATH), sha256: hex64 }).nullable(),
  prior: z.strictObject({ file: z.literal(PRIOR_FILE), sha256: hex64, rows: count }).nullable(),
  graph: z.strictObject({ file: z.literal(GRAPH_FILE), sha256: hex64, version: z.string(), edges: count, absent: z.array(term), terms: z.partialRecord(term, termSource), context: z.strictObject({ dishes: count, foods: count }) }),
  universe: z.strictObject({ version: z.string(), hash: hex64 }),
  sources: z.array(z.strictObject({ id: z.string(), name: z.string(), kind: z.enum(["nhanes", "fndds", "fdc"]), url: z.string().url(), licence: z.string(), terms: z.string(), use: z.string(), files: z.array(z.strictObject({ path: z.string(), sha256: hex64 })).min(1) })).min(1),
  withheld: z.array(z.strictObject({ id: z.string(), name: z.string(), reason: z.string() })), licenceCheck: z.literal("pass"), nhanes: NhanesSummarySchema.nullable(),
});
export type PriorsManifest = z.infer<typeof ManifestSchema>;

export const schemaIssues = (name: string, schema: z.ZodType, value: unknown): string[] => {
  const result = schema.safeParse(value);
  return result.success ? [] : result.error.issues.map((i) => `${name}${i.path.length ? `.${i.path.join(".")}` : ""}: ${i.message}${"keys" in i && Array.isArray(i.keys) ? ` (${i.keys.join(", ")})` : ""}`);
};
export function graphRuleIssues(graph: z.infer<typeof SubstituteGraphSchema>, keys?: ReadonlySet<string>): string[] {
  const out: string[] = [], counts = new Map<string, number>();
  for (const e of graph.edges) {
    if (e.from === e.to) out.push(`graph: self edge ${e.from}`);
    if (keys && (!keys.has(e.from) || !keys.has(e.to))) out.push(`graph: unknown food ${e.from} -> ${e.to}`);
    for (const a of graph.absent) if (e[a] !== undefined) out.push(`graph: absent term ${a} on ${e.from}`);
    counts.set(e.from, (counts.get(e.from) ?? 0) + 1);
  }
  for (const [k, v] of counts) if (v > MAX_NEIGHBOURS) out.push(`graph: ${k} has ${v} neighbours`);
  return out;
}
export function parsePriorRows(value: unknown): PriorRow[] | null {
  const p = PriorTableSchema.safeParse(value);
  return p.success && new Set(p.data.map((r) => `${r.cohort}|${r.food_key}`)).size === p.data.length ? p.data : null;
}
export function parseSubstituteGraph(value: unknown, keys?: ReadonlySet<string>): SubstituteGraph | null {
  const p = SubstituteGraphSchema.safeParse(value);
  return p.success && !graphRuleIssues(p.data, keys).length ? p.data as SubstituteGraph : null;
}
export const parseManifest = (value: unknown): PriorsManifest | null => { const p = ManifestSchema.safeParse(value); return p.success ? p.data : null; };
