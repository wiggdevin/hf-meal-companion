/** Phase 18 W2b fixtures for `occasion-fake-db.ts`. */
import type { Row } from "@/tests/helpers/occasion-fake-db";
export const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export type WorldOptions = {
  world?: "open" | "closed"; conditions?: string[]; allergens?: string[]; review?: boolean; flags?: string[];
  foodWorldSetAt?: string | null; onboardedAt?: string | null; defaultDueAt?: string | null; firstOpenedAt?: string | null;
};
export function worldTables(o: WorldOptions = {}): Record<string, Row[]> {
  const own = (id: string, name: string, [protein, carbohydrate, fat_total]: [number, number, number]) =>
    ({ id, user_id: A, name, per_100g: { protein, carbohydrate, fat_total } });
  const foods = [own("bread", "Bread, whole-wheat", [13, 41, 3.4]),
    own("chicken", "Chicken breast, roasted", [31, 0, 3.6]), own("brown-rice", "Rice, brown", [2.6, 23, 0.9])];
  return {
    user_settings: [{ user_id: A, food_world: o.world ?? "closed", food_world_set_at: o.foodWorldSetAt ?? null,
      onboarded_at: o.onboardedAt ?? null, food_world_default_due_at: o.defaultDueAt ?? null,
      first_opened_at: "firstOpenedAt" in o ? o.firstOpenedAt : "2026-10-01T08:00:00.000Z",
      diet_prefs: { flags: o.flags ?? [] }, rev: 3 }],
    constraint_profiles: [{ user_id: A, rev: 2, conditions: o.conditions ?? [], notes: null, avoid_allergens: o.allergens ?? [],
      avoid_food_ref_ids: [], banned_categories: [], custom_rules: [],
      rule_review_required: false, rule_reviewed_at: null, condition_review_required: o.review ?? false }],
    user_dietary_profiles: [], user_foods: foods, catalog_food_revisions: [], food_world_condition_confirmations: [],
    user_food_prefs: [{ user_id: A, food_ref_id: "ref-bread", status: "eats", role: "carb" },
      { user_id: A, food_ref_id: "ref-chicken", status: "eats", role: "protein" },
      { user_id: A, food_ref_id: "ref-brown-rice", status: "avoid", role: null }],
    food_refs: foods.map((f) => ({ id: `ref-${f.id}`, kind: "user", catalog_food_id: null, user_food_id: f.id, user_foods: f })),
    food_membership_revisions: [{ user_id: A, name_norm: "salmon", status: "avoid", rev: 1 }],
    account_rules_clock: [{ user_id: A, rules_rev: 5 }], evidence_clock: [{ id: 1, evidence_rev: 2 }],
  };
}
export function eatsEvidence() {
  const facts = (foodName: string) => ({ allergenTags: null, allergenEvidence: {}, checkedAllergens: [], ingredientsText: null,
    foodName, policyCategories: [], noCook: null, onEatsList: true, onAvoidList: false, role: "protein",
    facets: { human_food: { p: 1, rubricVersion: 1, judgedAt: "2026-10-01" } } });
  return { status: "ready" as const, preferenceFlags: [],
    byIdentity: { "ref:ref-bread": facts("Bread, whole-wheat"), "ref:ref-chicken": facts("Chicken breast, roasted") } };
}
