/** Pure NCHS ruling and activation-evidence gates for the pairing table. */
import type { ActivationEvidence, PairingManifest } from "@/lib/foods/pairing/schema";
import { pairWithFeatures, type PairingTable, type PairRow } from "@/lib/foods/pairing/table";
import { NHANES_RULING_PATH, NHANES_RULING_SHA256 } from "@/lib/foods/universe/prior";

const BASE_ROW_KEYS = new Set(["anchor", "side", "template", "part", "b", "pair"]);
export const ACTIVATION_GATE = { brier: 0.18, ece: 0.05, gain: 0.01, holdoutPairs: 400 } as const;
export const manifestNamesRuling = (m: Pick<PairingManifest, "ruling"> | null) =>
  m?.ruling?.path === NHANES_RULING_PATH && m.ruling.sha256 === NHANES_RULING_SHA256;

export function withoutCo(table: PairingTable): PairingTable {
  const rows: PairRow[] = [];
  for (const { anchor, side, template, part, b, jev, comp } of table.rows) {
    if (jev === undefined && comp === undefined) continue;
    rows.push({ anchor, side, template, part, b, ...(jev === undefined ? {} : { jev }), ...(comp === undefined ? {} : { comp }), pair: pairWithFeatures(b, { jev, comp }, table.weights) });
  }
  return { ...table, absent: [...new Set([...table.absent, "co" as const])], rows };
}
export const gatedPairingTable = (table: PairingTable, manifest: Pick<PairingManifest, "ruling"> | null, rulingOk = true) =>
  rulingOk && manifestNamesRuling(manifest) ? table : withoutCo(table);

export function evidenceGaps(evidence: ActivationEvidence | undefined): string[] {
  if (!evidence) return ["no validation evidence"];
  const out: string[] = [], c = evidence.calibration, r = evidence.replay;
  if (!c) out.push("no holdout calibration");
  else {
    if (c.status !== "passed") out.push(`holdout calibration ${c.status}`);
    if (c.holdoutPairs < ACTIVATION_GATE.holdoutPairs) out.push(`holdout of ${c.holdoutPairs} pairs < ${ACTIVATION_GATE.holdoutPairs}`);
    if (c.brier > ACTIVATION_GATE.brier) out.push(`Brier ${c.brier} > ${ACTIVATION_GATE.brier}`);
    if (c.ece > ACTIVATION_GATE.ece) out.push(`ECE ${c.ece} > ${ACTIVATION_GATE.ece}`);
    if (c.rawBrier - c.brier < ACTIVATION_GATE.gain) out.push(`gain over raw < ${ACTIVATION_GATE.gain}`);
  }
  if (!r) out.push("no W8 replay-lift record");
  else {
    if (!(r.ndcg5GainLo > 0)) out.push("replay NDCG@5 gain lower bound not above 0");
    if (r.implausibleRateDelta > 0) out.push("replay implausible-plate rate rose");
  }
  return out;
}
export function activationViolations(table: Pick<PairingTable, "weights" | "rows">, manifest: Pick<PairingManifest, "activation"> | null): string[] {
  const out: string[] = [], authorized = new Set<string>();
  const evidence = (manifest?.activation ?? {}) as Record<string, ActivationEvidence | undefined>;
  const terms = new Set([...Object.keys(table.weights), ...Object.keys(evidence)]);
  for (const row of table.rows) for (const k of Object.keys(row)) if (!BASE_ROW_KEYS.has(k)) terms.add(k);
  for (const term of terms) {
    const weight = (table.weights as Record<string, number>)[term] ?? 0, used = table.rows.some((r) => (r as Record<string, unknown>)[term] !== undefined);
    if (weight === 0 && !used) continue;
    const gaps = evidenceGaps(evidence[term]);
    if (gaps.length) out.push(`${term}: weight ${weight}${used ? " with rows" : ""} without authorization (${gaps.join("; ")})`);
    else authorized.add(term);
  }
  for (const row of table.rows) {
    if (!Object.keys(row).filter((k) => !BASE_ROW_KEYS.has(k)).some((t) => authorized.has(t))) out.push(`row ${row.anchor}|${row.side}|${row.template} carries no authorized term`);
  }
  return [...new Set(out)];
}
export function assertActivationAuthorized(table: Pick<PairingTable, "weights" | "rows">, manifest: Pick<PairingManifest, "activation"> | null): void {
  const violations = activationViolations(table, manifest);
  if (violations.length) throw new Error(`activation refused: ${violations.slice(0, 5).join("; ")}`);
}
