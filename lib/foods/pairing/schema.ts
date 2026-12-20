/** Strict allowlist schemas for W1c pairing artifacts (no respondent-level data permitted). */
import { z } from "zod";
import { MIN_EFFECTIVE_N, NHANES_RULING_PATH } from "@/lib/foods/universe/prior";
import { CO_FILE, PAIR_FEATURES, PAIR_FLOOR, pairKey, PAIRING_TABLE_VERSION, pairWithFeatures, SIDE_PARTS, TABLE_FILE, type PairFeature, type PairingTable } from "@/lib/foods/pairing/table";

const hex64 = z.string().regex(/^[0-9a-f]{64}$/), count = z.number().int().nonnegative(), unit = z.number().min(0).max(1);
const template = z.enum(["breakfast", "main", "snack"]), feature = z.enum(PAIR_FEATURES as unknown as [PairFeature, ...PairFeature[]]);
const key = z.string().regex(/^[a-z0-9][a-z0-9 -]{0,63}$/);

export const CoRowSchema = z.strictObject({ anchor: key, side: key, template, rate: unit, base_rate: z.number().gt(0).max(1), n_eff: z.number().int().min(MIN_EFFECTIVE_N) });
export const CoTableSchema = z.array(CoRowSchema);
export type CoRow = z.infer<typeof CoRowSchema>;
export const PairRowSchema = z.strictObject({ anchor: key, side: key, template, part: z.enum(SIDE_PARTS), b: z.number().min(PAIR_FLOOR).max(1), pair: z.number().min(PAIR_FLOOR).max(1), co: unit.optional(), jev: unit.optional(), comp: unit.optional() });
export const PairingTableSchema = z.strictObject({ type: z.literal("pairing"), version: z.literal(PAIRING_TABLE_VERSION), weights: z.strictObject({ co: z.number(), jev: z.number(), comp: z.number() }), floor: z.literal(PAIR_FLOOR), absent: z.array(feature), rows: z.array(PairRowSchema) });
export const ActivationEvidenceSchema = z.strictObject({
  calibration: z.strictObject({ status: z.enum(["passed", "failed"]), holdoutPairs: count, brier: unit, ece: unit, rawBrier: unit, report: z.string().min(1) }).nullable(),
  replay: z.strictObject({ ndcg5Gain: z.number(), ndcg5GainLo: z.number(), implausibleRateDelta: z.number(), days: count, report: z.string().min(1) }).nullable(),
});
export type ActivationEvidence = z.infer<typeof ActivationEvidenceSchema>;
export const PairingManifestSchema = z.strictObject({
  schema: z.literal(1), artifactHash: hex64, version: z.literal(PAIRING_TABLE_VERSION),
  ruling: z.strictObject({ path: z.literal(NHANES_RULING_PATH), sha256: hex64 }).nullable(),
  co: z.strictObject({ file: z.literal(CO_FILE), sha256: hex64, rows: count }).nullable(),
  table: z.strictObject({ file: z.literal(TABLE_FILE), sha256: hex64, rows: count, rowsHash: hex64, absent: z.array(feature) }),
  universe: z.strictObject({ version: z.string(), hash: hex64 }), curated: z.strictObject({ pairs: count, scored: count, excluded: count, hash: hex64 }),
  sources: z.array(z.strictObject({ id: z.string(), name: z.string(), kind: z.enum(["nhanes", "fndds", "fdc"]), url: z.string().url(), licence: z.string(), terms: z.string(), use: z.string(), files: z.array(z.strictObject({ path: z.string(), sha256: hex64 })).min(1) })),
  withheld: z.array(z.strictObject({ id: z.string(), name: z.string(), reason: z.string() })), licenceCheck: z.literal("pass"),
  nhanes: z.strictObject({ population: z.literal("U.S. adults 18 and over"), day: z.literal(1), occasions: z.string(), gramsThreshold: z.strictObject({ anchor: z.number(), side: z.number(), fat: z.number() }), minEffectiveN: z.literal(MIN_EFFECTIVE_N), transform: z.string(), pairsConsidered: count, pairsShipped: count, weight: z.number(), targetWeight: z.number(), requires: z.string(), report: z.string() }).nullable(),
  activation: z.strictObject({ co: ActivationEvidenceSchema.optional(), jev: ActivationEvidenceSchema.optional(), comp: ActivationEvidenceSchema.optional() }),
  jev: z.strictObject({ purpose: z.literal("pair_plausibility"), model: z.string(), promptVersion: z.string(), rubricVersion: z.string(), labels: count, calibration: z.strictObject({ status: z.enum(["frozen", "pass", "fail"]), reason: z.string(), report: z.string() }), weight: z.number(), targetWeight: z.number() }),
});
export type PairingManifest = z.infer<typeof PairingManifestSchema>;

export function parseCoRows(value: unknown): CoRow[] | null {
  const p = CoTableSchema.safeParse(value);
  return p.success && new Set(p.data.map((r) => `${r.anchor}|${r.side}|${r.template}`)).size === p.data.length ? p.data : null;
}
export function parsePairingTable(value: unknown): PairingTable | null {
  const p = PairingTableSchema.safeParse(value);
  if (!p.success) return null;
  const table = p.data as PairingTable;
  if (new Set(table.rows.map((r) => pairKey(r.anchor, r.side, r.template))).size !== table.rows.length) return null;
  return table.rows.every((r) => r.pair === pairWithFeatures(r.b, { co: r.co, jev: r.jev, comp: r.comp }, table.weights)) ? table : null;
}
export const parsePairingManifest = (value: unknown): PairingManifest | null => { const p = PairingManifestSchema.safeParse(value); return p.success ? p.data : null; };
