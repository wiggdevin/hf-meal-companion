/** Pure macro conversion and floor helpers; active revision supplies authoritative floors. */
import type { Macros } from "@/lib/types";

export const [FAT_G_MIN, CARB_G_MIN, KCAL_PER_G_PROTEIN, KCAL_PER_G_FAT, KCAL_PER_G_CARB, PCT_SUM, PCT_DECIMALS] = [50, 100, 4, 9, 4, 100, 2];
export type MacroPercents = { proteinPct: number; fatPct: number; carbPct: number };
export type GramTargets = { proteinG: number; fatG: number; carbG: number };
export type MacroFloors = { kcalMin: number; proteinGMin: number; fatGMin: number; carbGMin: number };
export type AuthoredSplit =
  | { mode: "percent"; kcalTrain: number; kcalRest: number; percent: MacroPercents }
  | { mode: "grams"; kcalTrain: number; kcalRest: number; grams: GramTargets };
const SCALE = 10 ** PCT_DECIMALS;
const round2 = (n: number) => Math.round(n * SCALE) / SCALE;
const ceil2 = (n: number) => Math.ceil(n * SCALE) / SCALE;
const remCarbs = (kcal: number, p: number, f: number) => (kcal - KCAL_PER_G_PROTEIN * p - KCAL_PER_G_FAT * f) / KCAL_PER_G_CARB;
export function percentToGrams(kcal: number, pct: MacroPercents): GramTargets {
  const proteinG = Math.round((kcal * pct.proteinPct) / 100 / KCAL_PER_G_PROTEIN);
  const fatG = Math.round((kcal * pct.fatPct) / 100 / KCAL_PER_G_FAT);
  return { proteinG, fatG, carbG: Math.round(remCarbs(kcal, proteinG, fatG)) };
}
/** Shared by preview and `authorTargets`; no floor applied here (checked writer enforces floors). */
export function authoredDays(split: AuthoredSplit): { training: Macros; rest: Macros; tooLow: "training" | "rest" | null } {
  const raw = split.mode === "percent" ? percentToGrams(split.kcalTrain, split.percent) : split.grams;
  const day = (kcal: number, carbG?: number): Macros => ({
    kcal, protein: raw.proteinG, fat: raw.fatG, carbs: carbG ?? Math.round(remCarbs(kcal, raw.proteinG, raw.fatG)),
  });
  const training = day(split.kcalTrain, split.mode === "grams" ? raw.carbG : undefined);
  const rest = day(split.kcalRest);
  return { training, rest, tooLow: training.carbs < 0 ? "training" : rest.carbs < 0 ? "rest" : null };
}
/** Floor protein/fat/carbs in order, raise kcal if required exceeds target, then apply kcalMin. */
export function applyFloors(
  kcal: number, grams: GramTargets, floors: MacroFloors,
): { kcal: number; grams: GramTargets; raisedToFloor: boolean } {
  const proteinG = Math.max(grams.proteinG, floors.proteinGMin);
  const fatG = Math.max(grams.fatG, floors.fatGMin);
  const carbExact = Math.max(floors.carbGMin, remCarbs(kcal, proteinG, fatG));
  const kcalRequired = KCAL_PER_G_PROTEIN * proteinG + KCAL_PER_G_FAT * fatG + KCAL_PER_G_CARB * carbExact;
  const raisedToFloor = kcalRequired > kcal;
  return {
    kcal: Math.max(raisedToFloor ? kcalRequired : kcal, floors.kcalMin),
    grams: { proteinG, fatG, carbG: Math.round(carbExact) },
    raisedToFloor,
  };
}

export function validatePercentProfile(
  pct: MacroPercents, kcalTrain: number, kcalRest: number, floors: MacroFloors,
): { ok: true } | { ok: false; error: string; minProteinPct: number; minFatPct: number } {
  const binding = Math.min(kcalTrain, kcalRest);
  const minProteinPct = ceil2((floors.proteinGMin * KCAL_PER_G_PROTEIN * 100) / binding);
  const minFatPct = ceil2((floors.fatGMin * KCAL_PER_G_FAT * 100) / binding);
  const reject = (error: string) => ({ ok: false as const, error, minProteinPct, minFatPct });
  if (round2(pct.proteinPct + pct.fatPct + pct.carbPct) !== PCT_SUM) return reject("percent_sum");
  for (const kcal of [kcalTrain, kcalRest]) {
    const g = percentToGrams(kcal, pct);
    if (g.proteinG < floors.proteinGMin) return reject("protein_below_floor");
    if (g.fatG < floors.fatGMin) return reject("fat_below_floor");
    if (g.carbG < floors.carbGMin) return reject("carbs_below_floor");
  }
  return { ok: true };
}

export function resolveProfileMacros(
  profile: { kcalTrain: number; kcalRest: number; proteinG: number; fatG: number; carbG: number },
  floors: MacroFloors,
): { training: Macros; rest: Macros; raisedToFloor: boolean } {
  const day = (kcal: number, carbG: number) => applyFloors(kcal, { proteinG: profile.proteinG, fatG: profile.fatG, carbG }, floors);
  const t = day(profile.kcalTrain, profile.carbG);
  const r = day(profile.kcalRest, Math.round(remCarbs(profile.kcalRest, profile.proteinG, profile.fatG)));
  const toMacros = (d: typeof t): Macros => ({ kcal: d.kcal, protein: d.grams.proteinG, carbs: d.grams.carbG, fat: d.grams.fatG });
  return { training: toMacros(t), rest: toMacros(r), raisedToFloor: t.raisedToFloor || r.raisedToFloor };
}
