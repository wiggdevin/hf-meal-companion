import type { FacetFoodInput } from "@/lib/foods/facet-keys";
import { OCCASION_RUBRIC_VERSION } from "@/lib/foods/facet-vocabulary";
import { facetOccasionScore } from "@/lib/meals/facet-affinity";
import { CALIBRATION_CUISINES, calibrationVerdict, MEAL_OCCASIONS, type CalibrationCuisine, type CuisineScore,
  type MealOccasion, type StoredOccasionCalibration } from "@/lib/foods/occasion-gate";
import { ratio, roundTo, sha256 } from "../_shared";

export type Label = boolean | null;
export type HoldoutItem = { id: string; cuisine: CalibrationCuisine; kind: "food" | "dish";
  food: FacetFoodInput; labels: Record<MealOccasion, Label> };
export type PantryItem = Omit<HoldoutItem, "kind"> & { role: "protein" | "carb" | "fat";
  per100g: { protein: number; carbs: number; fat: number } };
export type Holdout = { status: string; reviewedBy: string | null; reviewedAt: string | null;
  items: HoldoutItem[]; pantry: PantryItem[] };
export type GeneratedPlate = { occasion: MealOccasion; foodIds: string[] };
export type FacetScores = Record<string, Partial<Record<MealOccasion, number>>>;
export type PlateGenerator = (pantry: readonly PantryItem[], occ: MealOccasion, facets: FacetScores) => GeneratedPlate[];
export type Answers = Record<string, Partial<Record<MealOccasion, number>>>;
export type Observation = { id: string; cuisine: CalibrationCuisine; dish: boolean;
  occasion: MealOccasion; truth: boolean; p: number };
export type Thresholds = Record<MealOccasion, number>;
export type PlateRecord = GeneratedPlate & { cuisine: CalibrationCuisine; plausible: boolean };
export type CalibrationReport = {
  kind: "facets-occasion-calibration"; rubricVersion: number; model: string; measuredAt: string;
  holdout: { sha256: string; status: string; reviewed: boolean; items: number; pantry: number; pairs: number };
  thresholds: Thresholds;
  inSample: { balancedAccuracy: Record<MealOccasion, number>; perCuisine: Record<CalibrationCuisine, CuisineScore> };
  perCuisine: Record<CalibrationCuisine, CuisineScore>;
  curatedOnlyPlausibility: Record<CalibrationCuisine, number>;
  plates: PlateRecord[]; verdict: { passes: boolean; reasons: string[] }; answers: Answers;
};

const GRID = Array.from({ length: 35 }, (_, i) => (i + 65) / 100), SLUG = /^[a-z0-9-]{1,64}$/;
const r4 = (v: number) => roundTo(v, 4), nonEmpty = (v: unknown) => (typeof v === "string" && v.trim() ? v : null);
const share = (rows: readonly Observation[], t: Thresholds) =>
  ratio(rows.filter((r) => promoted(r.p, t[r.occasion]) === r.truth).length, rows.length);

function validateBase(item: Partial<HoldoutItem> | null | undefined, seen: Set<string>): asserts item is HoldoutItem {
  if (!item || !SLUG.test(item.id ?? "") || seen.has(item.id!)) throw new Error(`holdout: bad or duplicate id ${item?.id}`);
  seen.add(item.id!);
  if (!CALIBRATION_CUISINES.includes(item.cuisine!)) throw new Error(`holdout: ${item.id} has unknown cuisine`);
  if (!nonEmpty(item.food?.name)) throw new Error(`holdout: ${item.id} has no name`);
  for (const occ of MEAL_OCCASIONS) {
    if (![true, false, null].includes(item.labels?.[occ] as Label)) throw new Error(`holdout: ${item.id} ${occ} label`);
  }
}
export function parseHoldout(value: unknown): Holdout {
  const doc = value as Partial<Holdout> | null;
  if (!doc || typeof doc !== "object" || !Array.isArray(doc.items)) throw new Error("holdout: no items");
  const seen = new Set<string>();
  for (const item of doc.items) {
    validateBase(item, seen);
    if (item.kind !== "food" && item.kind !== "dish") throw new Error(`holdout: ${item.id} has no kind`);
  }
  const pantry = Array.isArray(doc.pantry) ? doc.pantry : [];
  for (const item of pantry) {
    validateBase(item as Partial<HoldoutItem>, seen);
    if (!["protein", "carb", "fat"].includes(item.role)) throw new Error(`holdout: ${item.id} has no role`);
    const m = item.per100g;
    if (!m || ![m.protein, m.carbs, m.fat].every((v) => Number.isFinite(v) && v >= 0) || m.protein + m.carbs + m.fat <= 0) {
      throw new Error(`holdout: ${item.id} macros`);
    }
  }
  return { status: typeof doc.status === "string" ? doc.status : "unknown",
    reviewedBy: nonEmpty(doc.reviewedBy), reviewedAt: nonEmpty(doc.reviewedAt), items: doc.items, pantry };
}

export const holdoutReviewed = (h: Holdout) => h.status !== "seed" && h.reviewedBy !== null && h.reviewedAt !== null;
export const promoted = (p: number, threshold: number) => facetOccasionScore(p, threshold) !== null;
export const holdoutSha256 = (raw: string) => sha256(raw);

export function observations(holdout: Holdout, answers: Answers): Observation[] {
  const all: HoldoutItem[] = [...holdout.items, ...holdout.pantry.map((i) => ({ ...i, kind: "food" as const }))];
  return all.flatMap((item) => MEAL_OCCASIONS.flatMap((occ) => {
    const truth = item.labels[occ];
    if (truth === null) return [];
    const p = answers[item.id]?.[occ];
    if (typeof p !== "number" || !Number.isFinite(p) || p < 0 || p > 1) throw new Error(`no answer for ${item.id} ${occ}`);
    return [{ id: item.id, cuisine: item.cuisine, dish: item.kind === "dish", occasion: occ, truth, p }];
  }));
}
export function balancedAccuracy(rows: readonly Observation[], threshold: number): number {
  let tp = 0, fn = 0, tn = 0, fp = 0;
  for (const r of rows) {
    if (r.truth) { if (promoted(r.p, threshold)) tp++; else fn++; }
    else if (promoted(r.p, threshold)) fp++; else tn++;
  }
  const rates = [tp + fn ? tp / (tp + fn) : null, tn + fp ? tn / (tn + fp) : null].filter((v): v is number => v !== null);
  return ratio(rates.reduce((s, v) => s + v, 0), rates.length);
}
export function selectThreshold(rows: readonly Observation[]): number {
  const scored = GRID.map((t) => balancedAccuracy(rows, t)), best = Math.max(...scored);
  const tied = scored.map((s) => s >= best - 1e-12), end = tied.lastIndexOf(true);
  let start = end;
  while (start > 0 && tied[start - 1]) start--;
  return GRID[Math.ceil((start + Math.max(start, end)) / 2)];
}
export const selectThresholds = (rows: readonly Observation[]) => Object.fromEntries(
  MEAL_OCCASIONS.map((occ) => [occ, selectThreshold(rows.filter((r) => r.occasion === occ))])) as Thresholds;

export function facetScoresFor(pantry: readonly PantryItem[], answers: Answers, thresholds: Thresholds): FacetScores {
  const out: FacetScores = {};
  for (const item of pantry) {
    const entries = MEAL_OCCASIONS.flatMap((occ) => {
      const s = facetOccasionScore(answers[item.id]?.[occ], thresholds[occ]);
      return s === null ? [] : [[occ, s] as const];
    });
    if (entries.length) out[item.id] = Object.fromEntries(entries);
  }
  return out;
}
export const judgePlate = (plate: GeneratedPlate, labels: ReadonlyMap<string, Record<MealOccasion, Label>>) =>
  plate.foodIds.length > 0 && plate.foodIds.every((id) => {
    const own = labels.get(id);
    if (!own) throw new Error(`plate names unknown food ${id}`);
    return own[plate.occasion] !== false;
  });

export function perCuisine(
  holdout: Holdout, rows: readonly Observation[], answers: Answers, thresholds: Thresholds,
  crossValidate: boolean, generate: PlateGenerator,
): { scores: Record<CalibrationCuisine, CuisineScore>; plates: PlateRecord[] } {
  const scores = {} as Record<CalibrationCuisine, CuisineScore>, plates: PlateRecord[] = [];
  for (const cuisine of CALIBRATION_CUISINES) {
    const own = rows.filter((r) => r.cuisine === cuisine);
    const used = crossValidate ? selectThresholds(rows.filter((r) => r.cuisine !== cuisine)) : thresholds;
    const pantry = holdout.pantry.filter((i) => i.cuisine === cuisine);
    const labels = new Map(pantry.map((i) => [i.id, i.labels])), facets = facetScoresFor(pantry, answers, used);
    const gen = MEAL_OCCASIONS.flatMap((occ) => generate(pantry, occ, facets).map((p) =>
      ({ ...p, cuisine, plausible: judgePlate(p, labels) })));
    plates.push(...gen);
    scores[cuisine] = { accuracy: r4(share(own, used)), dishAccuracy: r4(share(own.filter((r) => r.dish), used)),
      plausibility: r4(ratio(gen.filter((p) => p.plausible).length, gen.length)), pairs: own.length, plates: gen.length };
  }
  return { scores, plates };
}
export const evaluate = (
  holdout: Holdout, raw: string, answers: Answers, meta: { model: string; measuredAt: string }, generate: PlateGenerator,
): CalibrationReport => {
  const rows = observations(holdout, answers), thresholds = selectThresholds(rows);
  const cv = perCuisine(holdout, rows, answers, thresholds, true, generate);
  const curated = perCuisine(holdout, rows, {}, thresholds, false, (pantry, occ) => generate(pantry, occ, {}));
  const verdict = calibrationVerdict(cv.scores), reviewed = holdoutReviewed(holdout);
  if (!reviewed) verdict.reasons.push("holdout is a seed set not yet reviewed by the owner (gate stays shut)");
  return { kind: "facets-occasion-calibration", rubricVersion: OCCASION_RUBRIC_VERSION, model: meta.model,
    measuredAt: meta.measuredAt, thresholds, plates: cv.plates, perCuisine: cv.scores, answers,
    holdout: { sha256: holdoutSha256(raw), status: holdout.status, reviewed, items: holdout.items.length,
      pantry: holdout.pantry.length, pairs: rows.length },
    inSample: { balancedAccuracy: Object.fromEntries(MEAL_OCCASIONS.map((occ) => [
      occ, r4(balancedAccuracy(rows.filter((r) => r.occasion === occ), thresholds[occ]))])) as Record<MealOccasion, number>,
    perCuisine: perCuisine(holdout, rows, answers, thresholds, false, generate).scores },
    curatedOnlyPlausibility: Object.fromEntries(CALIBRATION_CUISINES.map((c) => [c, curated.scores[c].plausibility])) as
      Record<CalibrationCuisine, number>,
    verdict: { passes: verdict.passes && reviewed, reasons: verdict.reasons } };
};
export const storedCalibration = (r: CalibrationReport): StoredOccasionCalibration | null =>
  !r.verdict.passes || !r.holdout.reviewed ? null : {
    rubricVersion: r.rubricVersion, model: r.model, measuredAt: r.measuredAt,
    holdoutSha256: r.holdout.sha256, holdoutReviewed: r.holdout.reviewed,
    thresholds: r.thresholds, perCuisine: r.perCuisine,
  };
export const CALIBRATION_HEADER = "/* Generated by scripts/eval/facets-occasion-eval.ts --freeze. Do not hand-edit. */";
export const calibrationSource = (stored: StoredOccasionCalibration | null): string => `${CALIBRATION_HEADER}
import type { StoredOccasionCalibration } from "@/lib/foods/occasion-gate";

/**
 * The stored calibration the occasion-facet gate reads (lib/foods/occasion-gate.ts). \`null\` means
 * no passing calibration report exists yet, so v2 occasion facets abstain everywhere.
 */
export const OCCASION_CALIBRATION: StoredOccasionCalibration | null = ${
  stored === null ? "null" : JSON.stringify(stored, null, 2)};
`;
