/** TypeScript mirror of SQL `catalog_search` scoring weights (pinned by score-parity tests). */
import { normalizeBrand, type PrepState } from "./query";

export type QualityClass = "analytical" | "survey" | "label" | "crowd";
export type Features = {
  lexical: number; trigram: number; brandMatch: number; prepStateMatch: number;
  userPrior: number; qualityClass: number; eatsStatus: number;
};

export const WEIGHTS: Readonly<Features> = Object.freeze({
  lexical: 0.35, trigram: 0.2, brandMatch: 0.15, prepStateMatch: 0.1,
  userPrior: 0.1, qualityClass: 0.05, eatsStatus: 0.05,
});
export const ENERGY_MISMATCH_PENALTY = 0.25;
const PRIOR_SATURATION = 21;
const BRAND_SIMILARITY_THRESHOLD = 0.6;
const QUALITY: Readonly<Record<QualityClass, number>> = Object.freeze({ analytical: 1, survey: 0.75, label: 0.5, crowd: 0.25 });

const clamp01 = (n: number) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);

export const combine = (f: Features): number => clamp01(
  WEIGHTS.lexical * f.lexical + WEIGHTS.trigram * f.trigram + WEIGHTS.brandMatch * f.brandMatch
  + WEIGHTS.prepStateMatch * f.prepStateMatch + WEIGHTS.userPrior * f.userPrior
  + WEIGHTS.qualityClass * f.qualityClass + WEIGHTS.eatsStatus * f.eatsStatus,
);
export const userPriorScore = (logs90d: number): number =>
  logs90d > 0 ? Math.min(1, Math.log(1 + logs90d) / Math.log(PRIOR_SATURATION)) : 0;
export const qualityClassScore = (cls: QualityClass, flags: string[]): number =>
  Math.max(0, (QUALITY[cls] ?? 0) - (flags.includes("energy_mismatch") ? ENERGY_MISMATCH_PENALTY : 0));
export const prepStateMatchScore = (q: PrepState | null, row: PrepState | null): number =>
  q === null || q === "unknown" || row === null || row === "unknown" ? 0.5 : q === row ? 1 : 0;
export const brandMatchScore = (q: string | null, row: string | null, sim: number): number =>
  q === null ? 0 : row !== null && normalizeBrand(q) === normalizeBrand(row) ? 1 : sim >= BRAND_SIMILARITY_THRESHOLD ? BRAND_SIMILARITY_THRESHOLD : 0;
export const eatsStatusScore = (status: "eats" | "avoid" | null): number =>
  status === "eats" ? 1 : status === "avoid" ? 0 : 0.5;
export const featuresFromRow = (row: {
  f_lexical: number; f_trigram: number; f_brand: number; f_prep: number; f_prior: number; f_quality: number; f_eats: number;
}): Features => ({
  lexical: row.f_lexical, trigram: row.f_trigram, brandMatch: row.f_brand, prepStateMatch: row.f_prep,
  userPrior: row.f_prior, qualityClass: row.f_quality, eatsStatus: row.f_eats,
});
