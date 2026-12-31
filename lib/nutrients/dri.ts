// The person's own reference values for the twelve tracked nutrients, by sex, age and recorded life stage. Information, never a target.
import { ageOn } from "@/lib/profile/rate-eligibility";
import type { Settings } from "@/lib/types";
import { NUTRIENT_UNITS, TRACKED_MICROS, type NutrientCode } from "./codes";
import type { NutrientTotal } from "./totals";

export type DriRow = { code: NutrientCode; value: number; unit: string };
export type LifeStage = "pregnancy" | "breastfeeding";
export type DriReference = { rows: DriRow[] | null; note: string };
type Person = Pick<Settings, "sex" | "birthYear">;
const GRAMS_PER_UNIT: Record<string, number> = { g: 1, mg: 1e-3, "µg": 1e-6, ug: 1e-6 };

export function percentDri(total: NutrientTotal | undefined, dri: DriRow | undefined): number | null {
  if (!total || !dri || total.itemsWithValue === 0 || !(dri.value > 0)) return null;
  const [from, to] = [GRAMS_PER_UNIT[total.unit], GRAMS_PER_UNIT[dri.unit]];
  if (from === undefined || to === undefined) return null;
  return Math.round((((total.amount * from) / to) / dri.value) * 1000) / 10;
}

const AGES = ["19 to 30", "31 to 50", "51 to 70", "over 70"];
/**
 * RDA, or AI for fibre, potassium and sodium, which have no RDA. National Academies of Sciences, Engineering, and Medicine,
 * "Dietary Reference Intakes for Sodium and Potassium" (2019), Appendix J, the "Recommended Dietary Allowances and Adequate
 * Intakes" tables: Vitamins, Elements, and Total Water and Macronutrients. One row for each of `AGES`, in the order and units of
 * `TRACKED_MICROS`: fibre, iron, calcium, potassium, magnesium, zinc, vitamins C, D and B12, folate, vitamin A, sodium.
 */
const TABLE: Record<"women" | "men" | LifeStage, number[][]> = {
  women: [
    [25, 18, 1000, 2600, 310, 8, 75, 15, 2.4, 400, 700, 1500], [25, 18, 1000, 2600, 320, 8, 75, 15, 2.4, 400, 700, 1500],
    [21, 8, 1200, 2600, 320, 8, 75, 15, 2.4, 400, 700, 1500], [21, 8, 1200, 2600, 320, 8, 75, 20, 2.4, 400, 700, 1500],
  ],
  men: [
    [38, 8, 1000, 3400, 400, 11, 90, 15, 2.4, 400, 900, 1500], [38, 8, 1000, 3400, 420, 11, 90, 15, 2.4, 400, 900, 1500],
    [30, 8, 1000, 3400, 420, 11, 90, 15, 2.4, 400, 900, 1500], [30, 8, 1200, 3400, 420, 11, 90, 20, 2.4, 400, 900, 1500],
  ],
  pregnancy: [[28, 27, 1000, 2900, 350, 11, 85, 15, 2.6, 600, 770, 1500], [28, 27, 1000, 2900, 360, 11, 85, 15, 2.6, 600, 770, 1500]],
  breastfeeding: [[29, 9, 1000, 2800, 310, 12, 120, 15, 2.8, 500, 1300, 1500], [29, 9, 1000, 2800, 320, 12, 120, 15, 2.8, 500, 1300, 1500]],
};

/** The index in `AGES` on that date, -1 under 19, null without a birth year. */
function ageBand({ birthYear }: Person, onDate: string): number | null {
  if (typeof birthYear !== "number") return null;
  const age = ageOn(birthYear, onDate);
  return age < 19 ? -1 : age <= 30 ? 0 : age <= 50 ? 1 : age <= 70 ? 2 : 3;
}
/** Pregnancy and breastfeeding have values of their own up to age 50. */
export const lifeStageCounts = (person: Person, onDate: string): boolean =>
  person.sex !== "male" && !!TABLE.pregnancy[ageBand(person, onDate) ?? -1];

/** With no sex on the profile, or two life stages, each nutrient takes the higher value and the note says so. */
export function driReference(person: Person, onDate: string, stages: readonly LifeStage[] = []): DriReference {
  const band = ageBand(person, onDate);
  if (band === null) return { rows: null, note: "Add your birth year in Settings to compare with reference values." };
  if (band < 0) return { rows: null, note: "The reference values here are for adults aged 19 and over." };
  const staged = stages.length > 0 && lifeStageCounts(person, onDate);
  const groups = staged ? stages : person.sex === "female" ? ["women" as const] : person.sex === "male" ? ["men" as const] : ["women" as const, "men" as const];
  return {
    rows: TRACKED_MICROS.map((code, i) => ({ code, value: Math.max(...groups.map((g) => TABLE[g][band][i])), unit: NUTRIENT_UNITS[code] })),
    note: `Reference values for ${groups.join(" or ")} ${staged ? "at ages" : "aged"} ${AGES[band]}${groups.length > 1 ? ", whichever is higher" : ""}.`,
  };
}
