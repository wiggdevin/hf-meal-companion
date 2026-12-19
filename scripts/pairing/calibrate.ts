/** 5-fold cross-fitted Platt calibration of Jev pair labels against the human holdout. */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ACTIVATION_GATE } from "@/lib/foods/pairing/gate";
import { pairKey } from "@/lib/foods/pairing/table";
import { sha256Hex } from "@/lib/foods/sha256";
import { CUISINES } from "@/lib/foods/universe/vocabulary";
import { fmt, mdTable, mean } from "@/scripts/priors/artifact-io";
import { ece, widthBins, type CalibrationBin } from "@/scripts/priors/metrics";
import { holdoutShortfall, loadHoldout, MIN_LABELLED, type HoldoutLoad, type HumanLabel } from "@/scripts/pairing/holdout";

export type { HumanLabel };
export const GATE = ACTIVATION_GATE, FOLDS = 5;
export const CALIBRATION_FILE = "scripts/pairing/data/jev-calibration.json";
export const CALIBRATION_REPORT = "docs/pairing/w1c-calibration-report.md";
export type Platt = { a: number; b: number };
export type Scores = { brier: number; ece: number; curve: CalibrationBin[] };
export type Calibration = {
  status: "frozen" | "pass" | "fail"; reasons: string[]; labelled: number; withJev: number;
  raw: Scores | null; calibrated: Scores | null; co: Scores | null; platt: Platt | null;
  perCuisine: { cuisine: string; n: number; rawBrier: number; calibratedBrier: number }[];
};
const clampP = (p: number) => Math.min(1 - 1e-4, Math.max(1e-4, p));
const logit = (p: number) => Math.log(clampP(p) / (1 - clampP(p)));
const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));
export function fitPlatt(raw: readonly number[], labels: readonly number[]): Platt {
  let a = 1, b = 0;
  const ridge = 1e-3;
  for (let iter = 0; iter < 100; iter += 1) {
    let ga = ridge * (a - 1), gb = ridge * b, haa = ridge, hab = 0, hbb = ridge;
    raw.forEach((p, i) => {
      const x = logit(p), q = sigmoid(a * x + b), d = q - labels[i], w = q * (1 - q);
      ga += d * x; gb += d; haa += w * x * x; hab += w * x; hbb += w;
    });
    const det = haa * hbb - hab * hab;
    if (!(Math.abs(det) > 1e-12)) break;
    const da = (hbb * ga - hab * gb) / det, db = (haa * gb - hab * ga) / det;
    a -= da; b -= db;
    if (Math.abs(da) + Math.abs(db) < 1e-10) break;
  }
  return { a, b };
}
export const applyPlatt = (platt: Platt, p: number) => sigmoid(platt.a * logit(p) + platt.b);
export const foldOf = (id: string) => parseInt(sha256Hex(id).slice(0, 8), 16) % FOLDS;
export function scores(predicted: readonly number[], labels: readonly number[]): Scores {
  const n = predicted.length;
  const curve = widthBins({ predicted: Float64Array.from(predicted),
    weight: new Float64Array(n).fill(1), eaten: Float64Array.from(labels) });
  return { brier: mean(predicted.map((p, i) => (p - labels[i]) ** 2)), ece: ece(curve), curve };
}
export function crossFitted(rows: readonly { id: string; p: number; y: number }[]): number[] {
  const out = new Array<number>(rows.length);
  for (let f = 0; f < FOLDS; f += 1) {
    const train = rows.filter((r) => foldOf(r.id) !== f), platt = fitPlatt(train.map((r) => r.p), train.map((r) => r.y));
    rows.forEach((r, i) => { if (foldOf(r.id) === f) out[i] = applyPlatt(platt, r.p); });
  }
  return out;
}
export function calibrate(load: HoldoutLoad, raw: ReadonlyMap<string, number>, co?: ReadonlyMap<string, number>): Calibration {
  const rows = load.labels.filter((l) => raw.has(l.id)).map((l) => ({ id: l.id, p: raw.get(l.id)!, y: l.label, cuisine: l.cuisine }));
  const base = { labelled: load.labels.length, withJev: rows.length }, reasons = [...holdoutShortfall(load)];
  if (rows.length < load.labels.length) reasons.push(`${load.labels.length - rows.length} labelled pairs have no stored Jev label`);
  if (reasons.length || !rows.length) {
    return { status: "frozen", reasons: reasons.length ? reasons : ["no labelled pairs"], ...base,
      raw: null, calibrated: null, co: null, platt: null, perCuisine: [] };
  }
  const labels = rows.map((r) => r.y), rawS = scores(rows.map((r) => r.p), labels);
  const fitted = crossFitted(rows), calS = scores(fitted, labels);
  const coRows = co ? load.labels.filter((l) => co.has(l.id)) : [];
  const coS = coRows.length ? scores(coRows.map((l) => co!.get(l.id)!), coRows.map((l) => l.label)) : null;
  const fails = [
    ...(calS.brier > GATE.brier ? [`calibrated Brier ${fmt(calS.brier)} > ${GATE.brier}`] : []),
    ...(calS.ece > GATE.ece ? [`calibrated ECE ${fmt(calS.ece)} > ${GATE.ece}`] : []),
    ...(rawS.brier - calS.brier < GATE.gain ? [`gain over raw ${fmt(rawS.brier - calS.brier)} < ${GATE.gain}`] : []),
  ];
  const perCuisine = CUISINES.map((cuisine) => {
    const at = rows.map((r, i) => [r, i] as const).filter(([r]) => r.cuisine === cuisine);
    return { cuisine, n: at.length, rawBrier: mean(at.map(([r]) => (r.p - r.y) ** 2)),
      calibratedBrier: mean(at.map(([r, i]) => (fitted[i] - r.y) ** 2)) };
  });
  return { status: fails.length ? "fail" : "pass", reasons: fails, ...base, raw: rawS, calibrated: calS, co: coS,
    platt: fitPlatt(rows.map((r) => r.p), labels), perCuisine };
}
const curveTable = (curve: CalibrationBin[]) => mdTable(["bin", "share", "mean p", "observed"],
  curve.map((b) => [`${fmt(b.lo, 2)}–${fmt(b.hi, 2)}`, fmt(b.mass), fmt(b.predicted), fmt(b.observed)]));
export function calibrationReport(res: Calibration, model: string, storeLabels: number): string {
  const head = [
    "# W1c Jev pair labels: calibration on the human holdout (acceptance 1)", "",
    `Model \`${model}\`, purpose \`pair_plausibility\`, stored labels: ${storeLabels}. `
      + `Gate: Brier ≤ ${GATE.brier}, ECE ≤ ${GATE.ece}, gain ≥ ${GATE.gain}, ≥ ${MIN_LABELLED} pairs.`,
    `**Status: ${res.status.toUpperCase()}.** Labelled: ${res.labelled}; with Jev: ${res.withJev}.`, "",
  ];
  if (res.status === "frozen") return [...head, "Nothing calibrated ships:", ...res.reasons.map((r) => `- ${r}`), ""].join("\n");
  const rows: [string, Scores][] = [["raw Jev", res.raw!], ["calibrated (5-fold Platt)", res.calibrated!]];
  if (res.co) rows.push(["co-consumption (informative)", res.co]);
  return [
    ...head, ...mdTable(["probabilities", "Brier", "ECE"], rows.map(([n, v]) => [n, fmt(v.brier), fmt(v.ece)])), "",
    `Platt fit: a = ${fmt(res.platt!.a)}, b = ${fmt(res.platt!.b)}.`,
    ...(res.reasons.length ? ["Gate failures:", ...res.reasons.map((r) => `- ${r}`)] : ["The gate passes."]), "",
    "## Reliability, raw", "", ...curveTable(res.raw!.curve), "",
    "## Reliability, calibrated", "", ...curveTable(res.calibrated!.curve), "",
    "## By cuisine", "", ...mdTable(["cuisine", "n", "raw Brier", "calibrated Brier"],
      res.perCuisine.map((r) => [r.cuisine, r.n, fmt(r.rawBrier), fmt(r.calibratedBrier)])), "",
  ].join("\n");
}
export const storedCalibration = (r: Calibration, model: string) => ({
  status: r.status, reasons: r.reasons, model, labelled: r.labelled, withJev: r.withJev, platt: r.status === "pass" ? r.platt : null,
});
async function main(): Promise<void> {
  const [{ LANES }, { fixedPairs, holdoutCandidates, toItem }, { readStore, labelsFor }, { readCoFeatures }] = await Promise.all([
    import("@/lib/ai/lanes"), import("@/scripts/pairing/pairs"), import("@/scripts/pairing/labels"),
    import("@/scripts/pairing/artifact-io")]);
  const model = LANES.judge.model, cands = holdoutCandidates(fixedPairs()), store = readStore();
  const raw = labelsFor(store, cands.map(toItem), model), coByKey = readCoFeatures();
  const co = new Map(cands.flatMap((p) => {
    const v = coByKey.get(pairKey(p.anchor, p.side, p.template));
    return v === undefined ? [] : [[p.id, v] as const];
  }));
  const res = calibrate(loadHoldout(cands), raw, co);
  writeFileSync(CALIBRATION_REPORT, calibrationReport(res, model, store.labels.length));
  writeFileSync(CALIBRATION_FILE, `${JSON.stringify(storedCalibration(res, model), null, 2)}\n`);
  console.log(`calibration ${res.status}: ${res.reasons.slice(0, 3).join("; ")}${res.reasons.length > 3 ? " …" : ""}`);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) void main();
