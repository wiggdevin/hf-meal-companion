import type { CaptureMethod } from "@/lib/capture/flags";
import { percentileLerp, ratio } from "./_shared";

export type QuantitySource = "stated_mass" | "weighed" | "printed_label" | "reference_portion" | "unknown";
export type GoldItem = { label: string; grams: number | null; ids?: string[]; aliases?: string[]; quantitySource?: QuantitySource };
export type PredictedItem = { label: string; grams: number | null; ids?: string[] };
export type CapturePrediction = PredictedItem & { autoResolved: boolean; alternatives: PredictedItem[] };
export type CaptureCase = {
  id?: string; method: CaptureMethod;
  status: "scored" | "provider_failure" | "service_unavailable" | "evaluation_failure" | "capture_failure"
    | "setup_failure" | "media_missing" | "not_run" | "unlabelled";
  expected: GoldItem[]; predictions: CapturePrediction[]; mediaPresent?: boolean;
  captureInvoked?: boolean; error?: string; errorCode?: string; cleanupError?: string;
};
export type CaseCounts = { total: number; labelled: number; unlabelled: number; mediaPresent: number;
  mediaMissing: number; notRun: number; providerFailure: number; serviceUnavailable: number; scored: number };
export type EvalResult = { expected: GoldItem; got: PredictedItem | null; autoResolved: boolean; inTop3: boolean };
export type MethodScore = { method: CaptureMethod; n: number; failed: number; itemAccuracy: number | null;
  gramMae: number | null; autoResolved: number; autoResolveMeasured: number; autoResolveGold: number;
  autoResolvePrecision: number | null; top3Containment: number | null; top3N: number };
export type CaptureMethodScore = MethodScore & {
  cases: CaseCounts; goldItems: number; correct: number; misidentified: number; missing: number; extra: number;
  extraPerCase: number | null; taskFailureCases: number; canonicalMatches: number; labelOnlyMatches: number;
  canonicalGroundingCases: number; canonicalIncomplete: number; errorCodes: Record<string, number>;
  quantityN: number; quantityUnscored: number; quantityAmbiguous: number; quantityMedianAbs: number | null;
  quantityP90Abs: number | null; quantityMedianPercent: number | null; quantityP90Percent: number | null;
  autoResolveCoverage: number | null;
};

const PLURALS: Record<string, string> = { eggs: "egg", potatoes: "potato", tomatoes: "tomato", berries: "berry",
  olives: "olive", grapes: "grape", avocados: "avocado", bananas: "banana", cakes: "cake", squares: "square" };
const STATUSES = ["scored", "provider_failure", "service_unavailable", "evaluation_failure", "capture_failure", "setup_failure"];
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(/\s+/)
  .filter(Boolean).map((w) => PLURALS[w] ?? w).join(" ");
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const idKey = (item: PredictedItem) => `${[...(item.ids ?? [])].sort().join(",")}|${norm(item.label)}`;
const meanOrNull = (xs: number[]) => (xs.length ? ratio(xs.reduce((s, v) => s + v, 0), xs.length) : null);
const divOrNull = (a: number, b: number) => (b ? a / b : null);
const qtyScorable = (g: GoldItem, p: PredictedItem) =>
  ["stated_mass", "weighed", "printed_label"].includes(g.quantitySource ?? "") && g.grams !== null
  && Number.isFinite(g.grams) && g.grams > 0 && p.grams !== null && Number.isFinite(p.grams) && p.grams >= 0;
const canonicalCase = (exp: GoldItem[], preds: CapturePrediction[]) =>
  exp.length > 0 && exp.every((x) => (x.ids?.length ?? 0) > 0)
  && preds.filter((x) => x.autoResolved).every((x) => (x.ids?.length ?? 0) > 0);

export function identityTier(gold: GoldItem, predicted: PredictedItem): "id" | "label-only" | null {
  if (gold.ids !== undefined) return gold.ids.some((id) => predicted.ids?.includes(id)) ? "id" : null;
  const actual = norm(predicted.label);
  return actual.length > 0 && [gold.label, ...(gold.aliases ?? [])].some((l) => norm(l) === actual) ? "label-only" : null;
}

function assignment(expected: GoldItem[], predictions: CapturePrediction[], top3 = false): Map<number, number> {
  const owners = new Map<number, number>();
  const ordGold = expected.map((_, i) => i).sort((a, b) => Number(expected[b].ids !== undefined)
    - Number(expected[a].ids !== undefined) || cmp(idKey(expected[a]), idKey(expected[b]))
    || cmp(expected[a].quantitySource ?? "", expected[b].quantitySource ?? ""));
  const predKey = (p: CapturePrediction) => JSON.stringify([idKey(p), p.autoResolved, p.alternatives.map(idKey)]);
  const ordPred = predictions.map((_, i) => i).sort((a, b) => cmp(predKey(predictions[a]), predKey(predictions[b])));
  const matches = (g: GoldItem, p: CapturePrediction) => (top3 ? (p.autoResolved ? [p] : p.alternatives.slice(0, 3))
    .some((c) => identityTier(g, c) !== null) : identityTier(g, p) !== null);
  const visit = (gi: number, seen: Set<number>): boolean => {
    for (const pi of ordPred) {
      if (seen.has(pi) || !matches(expected[gi], predictions[pi])) continue;
      seen.add(pi);
      const owner = owners.get(pi);
      if (owner === undefined || visit(owner, seen)) { owners.set(pi, gi); return true; }
    }
    return false;
  };
  for (const gi of ordGold) visit(gi, new Set());
  return new Map([...owners].map(([pi, gi]) => [gi, pi]));
}

export function scoreMethod(method: CaptureMethod, results: EvalResult[]): MethodScore {
  const correct = results.filter((r) => r.got !== null && identityTier(r.expected, r.got) !== null);
  const errors = correct.filter((r) => qtyScorable(r.expected, r.got!)).map((r) => Math.abs(r.got!.grams! - r.expected.grams!));
  const auto = results.filter((r) => r.autoResolved && r.got !== null).map((r) => ({ ...r.got!, autoResolved: true, alternatives: [] }));
  const canon = canonicalCase(results.map((r) => r.expected), auto), top3N = canon ? results.length : 0;
  return { method, n: results.length, failed: results.length - correct.length,
    itemAccuracy: divOrNull(correct.length, results.length), gramMae: meanOrNull(errors), autoResolved: auto.length,
    autoResolveMeasured: canon ? auto.length : 0, autoResolveGold: top3N, autoResolvePrecision: null, top3N,
    top3Containment: divOrNull(canon ? results.filter((r) => r.inTop3 && (!r.autoResolved || correct.includes(r))).length : 0, top3N) };
}

export function scoreCases(method: CaptureMethod, allCases: CaptureCase[]): CaptureMethodScore {
  const cases = allCases.filter((c) => c.method === method), scored = cases.filter((c) => c.expected.length && STATUSES.includes(c.status));
  const cnt = (fn: (c: CaptureCase) => boolean) => cases.filter(fn).length;
  const counts: CaseCounts = { total: cases.length, labelled: cnt((c) => c.expected.length > 0),
    unlabelled: cnt((c) => !c.expected.length), mediaPresent: cnt((c) => c.mediaPresent === true),
    mediaMissing: cnt((c) => c.mediaPresent === false), notRun: cnt((c) => c.status === "not_run"),
    providerFailure: cnt((c) => c.status === "provider_failure"),
    serviceUnavailable: cnt((c) => c.status === "service_unavailable"), scored: scored.length };
  let n = 0, correct = 0, missing = 0, misidentified = 0, extra = 0, autoResolved = 0, autoCorrect = 0;
  let autoResolveMeasured = 0, autoResolveGold = 0, top3 = 0, top3N = 0, canonicalGroundingCases = 0;
  let quantityAmbiguous = 0, canonicalIncomplete = 0, canonicalMatches = 0, labelOnlyMatches = 0;
  let taskFailureCases = cnt((c) => !c.expected.length && STATUSES.includes(c.status) && c.status !== "scored");
  const abs: number[] = [], pct: number[] = [];
  for (const item of scored) {
    const preds = item.status === "scored" ? item.predictions : [], pairs = assignment(item.expected, preds);
    const wrong = Math.min(item.expected.length - pairs.size, preds.length - pairs.size);
    const absent = item.expected.length - pairs.size - wrong, extras = preds.length - pairs.size - wrong;
    n += item.expected.length; correct += pairs.size; misidentified += wrong; missing += absent; extra += extras;
    const auto = preds.filter((p) => p.autoResolved);
    autoResolved += auto.length;
    if (!canonicalCase(item.expected, preds)) canonicalIncomplete++;
    else {
      top3N += item.expected.length; top3 += assignment(item.expected, preds, true).size;
      if (item.status === "scored") {
        canonicalGroundingCases++; autoResolveMeasured += auto.length; autoResolveGold += item.expected.length;
        autoCorrect += assignment(item.expected, auto).size;
      }
    }
    if (wrong + absent + extras > 0 || item.status !== "scored") taskFailureCases++;
    const edges = item.expected.map((g) => preds.map((p, i) => (identityTier(g, p) !== null ? i : -1)).filter((i) => i >= 0));
    const deg = preds.map((_, i) => edges.filter((e) => e.includes(i)).length);
    const amb = edges.map((e) => e.length > 1 || e.some((i) => deg[i] > 1));
    quantityAmbiguous += amb.filter(Boolean).length;
    for (const [gi, pi] of pairs) {
      const g = item.expected[gi], p = preds[pi];
      if (identityTier(g, p) === "id") canonicalMatches++; else labelOnlyMatches++;
      if (amb[gi] || !qtyScorable(g, p)) continue;
      const err = Math.abs(p.grams! - g.grams!);
      abs.push(err); pct.push((err / g.grams!) * 100);
    }
  }
  const errorCodes: Record<string, number> = {};
  for (const c of cases.flatMap((x) => (x.errorCode ? [x.errorCode] : [])).sort()) errorCodes[c] = (errorCodes[c] ?? 0) + 1;
  return { method, cases: counts, goldItems: cases.reduce((s, c) => s + c.expected.length, 0),
    n, correct, missing, misidentified, extra, extraPerCase: divOrNull(extra, scored.length), failed: n - correct,
    itemAccuracy: divOrNull(correct, n), taskFailureCases, canonicalMatches, labelOnlyMatches,
    canonicalGroundingCases, canonicalIncomplete, errorCodes, quantityN: abs.length, quantityUnscored: n - abs.length,
    quantityAmbiguous, gramMae: meanOrNull(abs), quantityMedianAbs: percentileLerp(abs, 0.5),
    quantityP90Abs: percentileLerp(abs, 0.9), quantityMedianPercent: percentileLerp(pct, 0.5),
    quantityP90Percent: percentileLerp(pct, 0.9), autoResolved, autoResolveMeasured, autoResolveGold,
    autoResolvePrecision: divOrNull(autoCorrect, autoResolveMeasured),
    autoResolveCoverage: divOrNull(autoResolveMeasured, autoResolveGold), top3N, top3Containment: divOrNull(top3, top3N) };
}
