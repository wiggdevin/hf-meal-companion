/** Calibration gate for v2 occasion facets: re-checks stored holdout metrics before ranking uses them. */
import { OCCASION_RUBRIC_VERSION, type OccasionFacet } from "@/lib/foods/facet-vocabulary";
import { OCCASION_CALIBRATION } from "@/lib/foods/occasion-calibration.data";

export const CALIBRATION_CUISINES = ["south-asian", "east-asian", "latin-american", "mediterranean", "north-american-european", "west-african"] as const;
export type CalibrationCuisine = (typeof CALIBRATION_CUISINES)[number];
export const MEAL_OCCASIONS = ["breakfast", "lunch", "dinner", "snack"] as const;
export type MealOccasion = (typeof MEAL_OCCASIONS)[number];
export const OCCASION_FACET_OF: Readonly<Record<MealOccasion, OccasionFacet>> = { breakfast: "breakfast_fit", lunch: "lunch_fit", dinner: "dinner_fit", snack: "snack_fit" };
export const ACCEPTANCE = { minPerCuisine: 0.85, maxGapBelowBest: 0.10, minPairsPerCuisine: 20, minPlatesPerCuisine: 8 } as const;

export type CuisineScore = { plausibility: number; accuracy: number; dishAccuracy: number; pairs: number; plates: number };
export type StoredOccasionCalibration = {
  rubricVersion: number; model: string; measuredAt: string; holdoutSha256: string; holdoutReviewed: boolean;
  thresholds: Readonly<Record<MealOccasion, number>>; perCuisine: Readonly<Record<CalibrationCuisine, CuisineScore>>;
};
export type OccasionGate = { open: false; reason: string } | { open: true; rubricVersion: number; calibrationId: string; thresholds: Readonly<Record<MealOccasion, number>> };
const pct = (value: number) => `${(value * 100).toFixed(1)} %`;

export function calibrationVerdict(perCuisine: Readonly<Partial<Record<CalibrationCuisine, CuisineScore>>>) {
  const reasons: string[] = [], present = CALIBRATION_CUISINES.filter((c) => perCuisine[c]);
  for (const c of CALIBRATION_CUISINES) {
    const s = perCuisine[c];
    if (!s) { reasons.push(`${c}: not measured`); continue; }
    if (![s.accuracy, s.plausibility, s.dishAccuracy].every((v) => Number.isFinite(v) && v >= 0 && v <= 1)) { reasons.push(`${c}: malformed score`); continue; }
    if (!Number.isSafeInteger(s.pairs) || !Number.isSafeInteger(s.plates) || s.pairs < 0 || s.plates < 0) { reasons.push(`${c}: malformed sample counts`); continue; }
    if (s.pairs < ACCEPTANCE.minPairsPerCuisine) reasons.push(`${c}: only ${s.pairs} labelled pairs`);
    if (s.plates < ACCEPTANCE.minPlatesPerCuisine) reasons.push(`${c}: only ${s.plates} generated plates`);
    if (s.plausibility < ACCEPTANCE.minPerCuisine) reasons.push(`${c}: plate plausibility ${pct(s.plausibility)} < 85 %`);
  }
  const values = present.map((c) => perCuisine[c]!.plausibility).filter(Number.isFinite);
  if (values.length) {
    const best = Math.max(...values);
    for (const c of present) {
      const gap = best - perCuisine[c]!.plausibility;
      if (gap > ACCEPTANCE.maxGapBelowBest + 1e-9) reasons.push(`${c}: plausibility ${pct(gap)} below the best cuisine (> 10 points)`);
    }
  }
  return { passes: reasons.length === 0, reasons };
}
export function occasionFacetGate(calibration: StoredOccasionCalibration | null = OCCASION_CALIBRATION): OccasionGate {
  if (!calibration) return { open: false, reason: "no stored calibration report" };
  if (calibration.rubricVersion !== OCCASION_RUBRIC_VERSION) return { open: false, reason: `calibration is for rubric v${calibration.rubricVersion}` };
  if (!calibration.holdoutReviewed) return { open: false, reason: "holdout labels not reviewed by the owner" };
  for (const o of MEAL_OCCASIONS) {
    const t = calibration.thresholds?.[o];
    if (!Number.isFinite(t) || t <= 0 || t >= 1) return { open: false, reason: `no usable ${o} threshold` };
  }
  const verdict = calibrationVerdict(calibration.perCuisine ?? {});
  return verdict.passes
    ? { open: true, rubricVersion: calibration.rubricVersion, calibrationId: `${calibration.rubricVersion}:${calibration.model}:${calibration.holdoutSha256.slice(0, 12)}:${calibration.measuredAt}`, thresholds: { ...calibration.thresholds } }
    : { open: false, reason: verdict.reasons[0] ?? "calibration fails" };
}
