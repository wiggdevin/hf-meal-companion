/** W1c offline pairing build: co-consumption table, pairing table, manifest and report. */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { LANES } from "@/lib/ai/lanes";
import { assertActivationAuthorized } from "@/lib/foods/pairing/gate";
import { PAIR_PROMPT_VERSION, PAIR_RUBRIC_VERSION } from "@/lib/foods/pairing/questions";
import type { CoRow, PairingManifest } from "@/lib/foods/pairing/schema";
import {
  buildPairingTable, CO_FILE, PAIR_CO_TARGET_WEIGHT, PAIR_JEV_TARGET_WEIGHT, PAIRING_CURATED_SHA256,
  PAIR_WEIGHTS, pairKey, PAIRING_DIR, PAIRING_MANIFEST_FILE, PAIRING_TABLE_VERSION, rowsCuratedHash,
  TABLE_FILE, type PairingTable, type PairWeights,
} from "@/lib/foods/pairing/table";
import { UNIVERSE_HASH, UNIVERSE_VERSION } from "@/lib/foods/universe/manifest";
import { NHANES_RULING_PATH, NHANES_RULING_SHA256 } from "@/lib/foods/universe/prior";
import { pairingText } from "@/scripts/pairing/artifact-io";
import { applyPlatt, CALIBRATION_FILE, CALIBRATION_REPORT, type Platt } from "@/scripts/pairing/calibrate";
import { runPairingChecks } from "@/scripts/pairing/check-pairing";
import { ANCHOR_GRAMS, CO_TRANSFORM, coConsumption, coFeature, FAT_GRAMS, SIDE_GRAMS } from "@/scripts/pairing/co-consumption";
import { labelsFor, readStore, type LabelStore } from "@/scripts/pairing/labels";
import { loadOccasions, OCCASION_RULE } from "@/scripts/pairing/occasions";
import { anchorFamilies, curatedHash, fixedPairs, toItem, universeItems, type FixedPair } from "@/scripts/pairing/pairs";
import { PAIRING_REPORT, pairingReport } from "@/scripts/pairing/report";
import {
  buildGateReason, canonical, checkOrWrite, gzipBytes, readJson, sha256, sourceReceipts,
} from "@/scripts/priors/artifact-io";
import { loadCrosswalk } from "@/scripts/priors/inputs";
import { licenceFindings, SOURCES, WITHHELD } from "@/scripts/priors/sources";
import { resolveWorkspace } from "@/scripts/priors/workspace";

type StoredCalibration = { status: "frozen" | "pass" | "fail"; reasons: string[]; model: string; platt: Platt | null };
export type PairingBuild = {
  co: CoRow[] | null; table: PairingTable; manifest: PairingManifest;
  texts: Record<string, string | null>; occasions: number | null; preview: PairingTable | null;
};
export const CO_WEIGHT_REQUIRES = "co weight > 0 requires holdout + replay (the human pair holdout and the W8 replay)";
export const readCalibration = (root: string): StoredCalibration =>
  readJson<StoredCalibration>(join(root, CALIBRATION_FILE))
  ?? { status: "frozen", reasons: ["no calibration run"], model: LANES.judge.model, platt: null };

export function jevFeature(pairs: readonly FixedPair[], store: LabelStore, cal: StoredCalibration, model: string) {
  if (cal.status !== "pass" || !cal.platt || cal.model !== model) return null;
  const raw = labelsFor(store, pairs.map(toItem), model);
  return new Map(pairs.flatMap((p) => {
    const val = raw.get(p.id);
    return val === undefined ? [] : [[pairKey(p.anchor, p.side, p.template), applyPlatt(cal.platt!, val)] as const];
  }));
}
function nhanesCo(ws: string, pairs: readonly FixedPair[]) {
  const crosswalk = loadCrosswalk(ws), items = universeItems(), frame = loadOccasions(ws);
  const familyOf = new Map(anchorFamilies(items).flatMap((f) => f.members.map((k) => [k, f.key] as const)));
  const sideIsFat = new Map(items.filter((i) => i.entry.countable).flatMap((i) => {
    const p = i.parts.find((x) => x === "starch" || x === "veg" || x === "fat" || x === "fruit");
    return p ? [[i.entry.id, p === "fat"] as const] : [];
  }));
  const rows = coConsumption({ occasions: frame.occasions, clusters: frame.clusters, familyOf, sideIsFat, pairs,
    expand: (rel, code) => crosswalk.expanders[rel].expand(code) });
  return { rows, occasions: frame.occasions.length };
}
export function buildPairing(root: string, options: { workspace?: string; weights?: PairWeights } = {}): PairingBuild {
  const weights = options.weights ?? PAIR_WEIGHTS, model = LANES.judge.model, pairs = fixedPairs();
  if (curatedHash(pairs) !== PAIRING_CURATED_SHA256) {
    throw new Error(`curated pair scores changed (${curatedHash(pairs)}); review them and move PAIRING_CURATED_SHA256`);
  }
  const gate = buildGateReason(root), inputs = gate ? [] : SOURCES, lic = licenceFindings(inputs, !gate);
  if (lic.length) throw new Error(lic.map((i) => `${i.source}: ${i.problem}`).join("; "));
  let co: CoRow[] | null = null, occasions: number | null = null, sources: PairingManifest["sources"] = [];
  if (!gate) {
    const ws = resolveWorkspace(root, options.workspace);
    sources = sourceReceipts(inputs, ws, (s) =>
      (s.kind === "nhanes" ? "Day 1 individual foods and occasions: the co-consumption pair rates" : s.use));
    ({ rows: co, occasions } = nhanesCo(ws, pairs));
  }
  const store = readStore(join(root, "scripts/pairing/data/jev-pair-labels.json")), cal = readCalibration(root);
  const coMap = co ? new Map(co.map((r) => [pairKey(r.anchor, r.side, r.template), coFeature(r)])) : null;
  const table = buildPairingTable(pairs, { co: coMap, jev: jevFeature(pairs, store, cal, model), comp: null }, weights);
  const preview = coMap ? buildPairingTable(pairs, { co: coMap, jev: null, comp: null }, { ...weights, co: PAIR_CO_TARGET_WEIGHT }) : null;
  const coText = co ? pairingText(co) : null, tableText = pairingText(table);
  const scored = pairs.filter((p) => p.b >= table.floor).length;
  const reason = cal.reasons.length ? `${cal.reasons[0]}${cal.reasons.length > 1 ? ` (+${cal.reasons.length - 1} more)` : ""}` : "passes";
  const manifest: PairingManifest = {
    schema: 1, version: PAIRING_TABLE_VERSION,
    artifactHash: sha256(`${co ? canonical(co) : "null"}\n${canonical(table)}`),
    ruling: gate ? null : { path: NHANES_RULING_PATH, sha256: NHANES_RULING_SHA256 },
    co: co ? { file: CO_FILE, sha256: sha256(coText!), rows: co.length } : null,
    table: { file: TABLE_FILE, sha256: sha256(tableText), rows: table.rows.length,
      rowsHash: rowsCuratedHash(table.rows), absent: table.absent },
    universe: { version: UNIVERSE_VERSION, hash: UNIVERSE_HASH },
    curated: { pairs: pairs.length, scored, excluded: pairs.length - scored, hash: curatedHash(pairs) },
    activation: {}, sources, withheld: WITHHELD.filter((i) => i.id === "ahn-2011"), licenceCheck: "pass",
    nhanes: co ? { population: "U.S. adults 18 and over", day: 1, occasions: OCCASION_RULE,
      gramsThreshold: { anchor: ANCHOR_GRAMS, side: SIDE_GRAMS, fat: FAT_GRAMS }, minEffectiveN: 30, transform: CO_TRANSFORM,
      pairsConsidered: scored, pairsShipped: co.length, weight: weights.co, targetWeight: PAIR_CO_TARGET_WEIGHT,
      requires: CO_WEIGHT_REQUIRES, report: PAIRING_REPORT } : null,
    jev: { purpose: "pair_plausibility", model, promptVersion: PAIR_PROMPT_VERSION, rubricVersion: PAIR_RUBRIC_VERSION,
      labels: store.labels.length, calibration: { status: cal.status, reason, report: CALIBRATION_REPORT },
      weight: weights.jev, targetWeight: PAIR_JEV_TARGET_WEIGHT },
  };
  assertActivationAuthorized(table, manifest);
  const findings = runPairingChecks({ co, table, manifest });
  if (findings.length) throw new Error(findings.join("; "));
  return { co, table, manifest, occasions, preview,
    texts: { [CO_FILE]: coText, [TABLE_FILE]: tableText, [PAIRING_MANIFEST_FILE]: pairingText(manifest) } };
}
function main(): void {
  const root = process.cwd(), checkOnly = process.argv.includes("--check");
  let build: PairingBuild;
  try { build = buildPairing(root); }
  catch (e) { console.error(`build refused: ${e instanceof Error ? e.message : String(e)}`); process.exit(1); }
  const dir = join(root, PAIRING_DIR), previous = readJson<{ artifactHash?: string }>(join(dir, PAIRING_MANIFEST_FILE));
  checkOrWrite(dir, build.manifest.artifactHash, checkOnly, build.texts, previous);
  const sizes = Object.fromEntries(Object.entries(build.texts).map(([f, t]) =>
    [f, t ? { raw: Buffer.byteLength(t), gzip: gzipBytes(t) } : null]));
  writeFileSync(join(root, PAIRING_REPORT), pairingReport({ ...build, sizes }));
  console.log(`artifact hash ${build.manifest.artifactHash}; co ${build.co?.length ?? 0} rows; table ${build.table.rows.length} rows; `
    + `absent ${build.table.absent.join(", ") || "none"}; sizes ${JSON.stringify(sizes)}`);
}
if (process.argv[1]?.endsWith("scripts/pairing/build.ts")) main();
