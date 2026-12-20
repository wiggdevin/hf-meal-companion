/** Phase 18 W1 cuisine × rule-profile matrix helper (7 dates, 4 slots, 2,000 kcal / 140 g protein). */
import { describe, expect, it } from "vitest";
import type { Food } from "@/lib/foods";
import { deriveItem, type UniverseItem } from "@/lib/foods/universe/derive";
import { cuisineEntries } from "@/lib/foods/universe/manifest";
import type { CuisineKey } from "@/lib/foods/universe/vocabulary";
import { universeVerdict as admissionVerdict } from "@/lib/foods/world/admission";
import { planDay, type DayPlan, type DaySlot } from "@/lib/meals/day";
import { usableForGeneration } from "@/lib/meals/pool";
import { EMPTY_PROFILE, type ConstraintProfile, type PolicyVerdict } from "@/lib/policy/constraints";
import type { PolicyPreferenceFlag } from "@/lib/policy/facet-rules";
export type RuleProfile = { key: string; profile: ConstraintProfile; flags: PolicyPreferenceFlag[] };
const allergens = (...keys: string[]): ConstraintProfile => ({ ...EMPTY_PROFILE, avoid_allergens: keys });
const rp = (key: string, profile: ConstraintProfile, flags: PolicyPreferenceFlag[] = []): RuleProfile => ({ key, profile, flags });
/** Halal uses `no_pork` because the `halal` flag requires certification evidence no universe item carries. */
export const RULE_PROFILES: readonly RuleProfile[] = [
  rp("none", EMPTY_PROFILE), rp("vegetarian", EMPTY_PROFILE, ["vegetarian"]), rp("vegan", EMPTY_PROFILE, ["vegan"]),
  rp("gluten-free", allergens("gluten")), rp("dairy-free", allergens("dairy")),
  rp("peanut+tree-nut", allergens("peanut", "tree-nut")), rp("shellfish+fish", allergens("shellfish", "fish")),
  rp("no-pork (halal practice)", EMPTY_PROFILE, ["no_pork"]),
];
export const MATRIX_DATES = [
  "2026-10-05", "2026-10-06", "2026-10-07", "2026-10-08", "2026-10-09", "2026-10-10", "2026-10-11",
] as const;
const SLOT = { kcal: 500, protein: 35, carbs: 52.5, fat: 16.7 };
export const MATRIX_SLOTS: readonly DaySlot[] = ["08:00", "11:30", "15:00", "18:30"]
  .map((clock, i) => ({ id: `meal-${i + 1}` as DaySlot["id"], clock, target: SLOT }));
export const universeVerdict = (rules: RuleProfile, item: UniverseItem): PolicyVerdict["verdict"] =>
  admissionVerdict({ profile: rules.profile, preferenceFlags: rules.flags, avoidFamilies: new Set() }, item).verdict;
export const admittedPool = (cuisine: CuisineKey, rules: RuleProfile): Food[] =>
  cuisineEntries(cuisine).map((entry) => deriveItem(entry))
    .filter((item): item is UniverseItem => item !== null && item.entry.countable)
    .filter((item) => universeVerdict(rules, item) === "allowed")
    .map((item) => ({ ...item.food, status: "eats" as const })).filter(usableForGeneration);
export const matrixDay = (date: string, pool: readonly Food[]): DayPlan => planDay(date, MATRIX_SLOTS, pool);
export const MATRIX_SPLIT: readonly (readonly CuisineKey[])[] = [
  ["american", "latin_american", "italian"], ["mediterranean", "south_asian", "chinese"],
  ["japanese", "korean", "southeast_asian"], ["caribbean", "african", "european_other"],
];
export function describeCuisineMatrix(cuisines: readonly CuisineKey[]): void {
  for (const cuisine of cuisines) {
    describe(`universe matrix: ${cuisine} (with the base)`, () => {
      it.each(RULE_PROFILES.map((rules) => [rules.key, rules] as const))("%s: a plate in every slot on 7 dates", (_k, rules) => {
        const pool = admittedPool(cuisine, rules);
        for (const date of MATRIX_DATES) {
          const plan = matrixDay(date, pool);
          expect([date, plan.shortages]).toEqual([date, []]);
          expect(plan.plates.map((row) => row.slot)).toEqual(MATRIX_SLOTS.map((slot) => slot.id));
        }
      }, 60_000);
    });
  }
}
