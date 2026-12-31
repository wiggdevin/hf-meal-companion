/** Pure U.S. NHANES aggregate population-prior contract, cohort resolution, and part-centred scoring. */
import type { Part } from "@/lib/meals/parts";

export const NHANES_RULING_PATH = "docs/decisions/2026-10-05-nhanes-aggregate-use.md";
export const NHANES_RULING_SHA256 = "ba75320567a14be34538ad7564037f1660ed5db2f036dd9b3a520722dd945578";
export const ARTIFACT_DIR = "lib/foods/universe/artifacts";
export const PRIOR_FILE = "population-prior.json", GRAPH_FILE = "substitute-graph.json", MANIFEST_FILE = "priors-manifest.json";
export const NATIONAL_COHORT = "national", PRIOR_COUNTRY = "US", ADULT_AGE = 18, MIN_EFFECTIVE_N = 30, PRIOR_CAP = 1.5;
export const PRIOR_SEXES = ["female", "male"] as const;
export const PRIOR_AGE_BANDS = ["18_29", "30_39", "40_49", "50_59", "60_69", "70_plus"] as const;
export const PRIOR_AGE_LOWS = [18, 30, 40, 50, 60, 70] as const;
export const PRIOR_COHORTS: readonly string[] = [NATIONAL_COHORT, ...PRIOR_SEXES.flatMap((sex) => PRIOR_AGE_BANDS.map((band) => `${sex}_${band}`))];

export type PriorRow = { cohort: string; food_key: string; rate: number; n_eff: number };
export type AccountNeutralReason = "country_unset" | "country_not_us";
export type NeutralReason = "ruling_missing" | "ruling_changed" | "manifest_invalid" | "manifest_unnamed" | "artifact_missing" | "artifact_invalid" | AccountNeutralReason;
export type PopulationPrior = { status: "loaded"; byCohort: ReadonlyMap<string, ReadonlyMap<string, number>> } | { status: "neutral"; reason: NeutralReason };
export type PriorAccount = { countryCode?: string | null; sex?: "female" | "male" | null; birthYear?: number | null };
export type AccountPrior = { prior: PopulationPrior; cohort: string };

export function priorCohort(prior: PopulationPrior, sex: "female" | "male" | null, age: number | null): string {
  if (prior.status !== "loaded" || !sex || age === null || !Number.isFinite(age) || age < ADULT_AGE) return NATIONAL_COHORT;
  const key = `${sex}_${PRIOR_AGE_BANDS[PRIOR_AGE_LOWS.reduce<number>((found, low, i) => (age >= low ? i : found), 0)]}`;
  return prior.byCohort.has(key) ? key : NATIONAL_COHORT;
}
export const ageOn = (birthYear: number | null | undefined, onDate: string): number | null => {
  const m = /^(\d{4})-\d{2}-\d{2}$/.exec(onDate);
  return m && typeof birthYear === "number" && Number.isInteger(birthYear) && Number(m[1]) - birthYear >= 0 ? Number(m[1]) - birthYear : null;
};
/** No country set reads as the U.S. (docs/decisions/2026-12-31-no-country-us-prior.md): with no prior, rare foods come up as often as common ones. */
export const usesPrior = (account: PriorAccount): boolean => (account.countryCode ?? PRIOR_COUNTRY) === PRIOR_COUNTRY;
export function accountPrior(loaded: PopulationPrior, account: PriorAccount, onDate: string): AccountPrior {
  if (!usesPrior(account)) return { prior: { status: "neutral", reason: "country_not_us" }, cohort: NATIONAL_COHORT };
  return { prior: loaded, cohort: priorCohort(loaded, account.sex === "female" || account.sex === "male" ? account.sex : null, ageOn(account.birthYear, onDate)) };
}
export function priorFromRows(rows: readonly PriorRow[]): PopulationPrior {
  const byCohort = new Map<string, Map<string, number>>();
  for (const row of rows) { const c = byCohort.get(row.cohort) ?? new Map<string, number>(); c.set(row.food_key, row.rate); byCohort.set(row.cohort, c); }
  return byCohort.has(NATIONAL_COHORT) ? { status: "loaded", byCohort } : { status: "neutral", reason: "artifact_invalid" };
}
const logit = (p: number) => Math.log(p / (1 - p));
const median = (values: number[]) => { const s = [...values].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

export function priorScores(prior: PopulationPrior, cohort: string, parts: Readonly<Record<string, readonly Part[]>>): Record<string, number> {
  const keys = Object.keys(parts).sort(), out: Record<string, number> = Object.fromEntries(keys.map((k) => [k, 0]));
  if (prior.status !== "loaded") return out;
  const national = prior.byCohort.get(NATIONAL_COHORT)!, own = prior.byCohort.get(cohort) ?? national;
  const rateOf = (k: string) => own.get(k) ?? national.get(k);
  const groups = new Map<Part, string[]>();
  for (const k of keys) { const part = parts[k][0]; if (part && rateOf(k) !== undefined) groups.set(part, [...(groups.get(part) ?? []), k]); }
  for (const members of groups.values()) {
    const centre = median(members.map((k) => logit(rateOf(k)!)));
    for (const k of members) out[k] = Math.max(-PRIOR_CAP, Math.min(PRIOR_CAP, logit(rateOf(k)!) - centre));
  }
  return out;
}
