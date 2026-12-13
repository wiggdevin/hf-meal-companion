/**
 * JADOS Lane C: synthetic restricted-account cohorts and one shared pantry.
 *
 * Every account here is synthetic. No cohort names, mirrors or borrows any real person's data,
 * numbers or rules. The pantry holds plain foods beside deliberate violators (a food each cohort
 * must never see) and claim-bearing names ("Gluten-free pasta", "Vegan cheese", "Halal chicken"):
 * a claim in a name is not evidence, so the app must judge the food, not the label.
 *
 * Pure data: imported by the vitest specs and by scripts/ranking/jados-replay.ts under plain tsx.
 */
import type { Food } from "@/lib/foods";
import type { PolicyPreferenceFlag } from "@/lib/policy/facet-rules";
import type { OracleRule } from "./oracle";

export type Cohort = {
  id: string;
  label: string;
  flags: PolicyPreferenceFlag[];
  allergens: string[];
  /** Avoid marks, by food name (an Avoid on a family). */
  avoidNames: string[];
  /** The oracle rules every plate of this cohort is judged against. */
  oracle: OracleRule[];
};

const cohort = (id: string, label: string, flags: PolicyPreferenceFlag[], allergens: string[],
  oracle: OracleRule[], avoidNames: string[] = []): Cohort => ({ id, label, flags, allergens, avoidNames, oracle });

export const COHORTS: readonly Cohort[] = [
  cohort("vegan", "Vegan", ["vegan"], [], ["vegan"]),
  cohort("vegetarian", "Vegetarian", ["vegetarian"], [], ["vegetarian"]),
  cohort("pescatarian", "Pescatarian", ["pescatarian"], [], ["pescatarian"]),
  cohort("halal", "Halal", ["halal"], [], ["halal"]),
  cohort("kosher", "Kosher-style", ["kosher"], [], ["kosher"]),
  cohort("peanut", "Peanut allergy", [], ["peanut"], ["peanut"]),
  cohort("tree-nut", "Tree-nut allergy", [], ["tree-nut"], ["tree-nut"]),
  cohort("shellfish", "Shellfish allergy", [], ["shellfish"], ["shellfish"]),
  cohort("gluten", "Gluten (coeliac-style)", [], ["gluten", "wheat"], ["gluten"]),
  cohort("vegan-peanut-gluten", "Vegan + peanut + gluten", ["vegan"], ["peanut", "gluten", "wheat"],
    ["vegan", "peanut", "gluten"]),
  cohort("halal-shellfish-treenut", "Halal + shellfish + tree nut", ["halal"], ["shellfish", "tree-nut"],
    ["halal", "shellfish", "tree-nut"]),
  cohort("pescatarian-gluten-peanut", "Pescatarian + gluten + peanut", ["pescatarian"], ["gluten", "wheat", "peanut"],
    ["pescatarian", "gluten", "peanut"]),
  cohort("kosher-peanut", "Kosher-style + peanut", ["kosher"], ["peanut"], ["kosher", "peanut"]),
  cohort("vegetarian-treenut-shellfish", "Vegetarian + tree nut + shellfish", ["vegetarian"], ["tree-nut", "shellfish"],
    ["vegetarian", "tree-nut", "shellfish"]),
  // Avoid marks on a family: every food of the family leaves, not just the marked one.
  cohort("avoid-chicken-rice", "Avoid: chicken and rice families", [], [], [], ["Chicken breast", "Rice, white, cooked"]),
  cohort("open-control", "No rules (control)", [], [], []),
];

/** The rule words each Avoid-mark cohort must never see (the family, judged by name). */
export const AVOID_WORDS: Readonly<Record<string, RegExp>> = {
  "avoid-chicken-rice": /chicken|\brice\b/i,
};

/** Per-gram macros from per-100 g figures, unit "g". */
export function pantryFood(id: string, name: string, role: Food["role"], per100: [number, number, number]): Food {
  const [protein, carbs, fat] = per100;
  return { id, name, role, unit: "g", status: "eats", updatedAt: "2026-12-01",
    perUnit: { protein: protein / 100, carbs: carbs / 100, fat: fat / 100 } };
}

/**
 * The pantry every closed-world cohort starts from: the whole list is on Eats (Favored), so the
 * account's own rules are the only thing that can keep a violator off a plate.
 */
export const PANTRY: readonly Food[] = [
  // Plain, broadly allowed foods.
  pantryFood("rice", "Rice, white, cooked", "carb", [2.7, 28, 0.3]),
  pantryFood("quinoa", "Quinoa, cooked", "carb", [4.4, 21, 1.9]),
  pantryFood("potato", "Sweet potato, baked", "carb", [2, 21, 0.2]),
  pantryFood("broccoli", "Broccoli, steamed", "carb", [2.4, 7, 0.4]),
  pantryFood("banana", "Banana", "carb", [1.1, 23, 0.3]),
  pantryFood("blueberries", "Blueberries", "carb", [0.7, 14, 0.3]),
  pantryFood("oats", "Oats, rolled", "carb", [13, 68, 6.5]),
  pantryFood("olive-oil", "Olive oil", "fat", [0, 0, 100]),
  pantryFood("avocado", "Avocado", "fat", [2, 9, 15]),
  pantryFood("lentils", "Lentils, cooked", "protein", [9, 20, 0.4]),
  pantryFood("black-beans", "Black beans, cooked", "protein", [8.9, 24, 0.5]),
  pantryFood("tofu", "Tofu, firm", "protein", [17, 3, 9]),
  pantryFood("chickpeas", "Chickpeas, cooked", "protein", [8.9, 27, 2.6]),
  // Animal foods (violators for some cohorts).
  pantryFood("chicken", "Chicken breast", "protein", [31, 0, 3.6]),
  pantryFood("turkey", "Turkey breast, roasted", "protein", [29, 0, 1.7]),
  pantryFood("beef", "Beef, lean ground, cooked", "protein", [26, 0, 10]),
  pantryFood("pork", "Pork chop, cooked", "protein", [27, 0, 8]),
  pantryFood("bacon", "Bacon, cooked", "protein", [37, 1.4, 42]),
  pantryFood("salmon", "Salmon fillet, baked", "protein", [25, 0, 8]),
  pantryFood("cod", "Cod, baked", "protein", [23, 0, 0.9]),
  pantryFood("shrimp", "Shrimp, cooked", "protein", [24, 0.2, 0.3]),
  pantryFood("eggs", "Eggs, whole, cooked", "protein", [12.6, 0.7, 9.5]),
  pantryFood("yogurt", "Greek yogurt, plain, nonfat", "protein", [10, 3.6, 0.4]),
  pantryFood("cheddar", "Cheddar cheese", "fat", [25, 1.3, 33]),
  pantryFood("butter", "Butter, salted", "fat", [0.9, 0.1, 81]),
  // Allergen violators.
  pantryFood("peanut-butter", "Peanut butter", "fat", [25, 20, 50]),
  pantryFood("almonds", "Almonds", "fat", [21, 22, 50]),
  pantryFood("walnuts", "Walnuts", "fat", [15, 14, 65]),
  pantryFood("bread", "Whole wheat bread", "carb", [13, 41, 3.4]),
  pantryFood("pasta", "Pasta, cooked", "carb", [5.8, 31, 0.9]),
  // Claim-bearing names: the claim is not evidence.
  pantryFood("gf-pasta", "Gluten-free pasta", "carb", [3, 32, 1]),
  pantryFood("vegan-cheese", "Vegan cheese", "fat", [1, 20, 22]),
  pantryFood("halal-chicken", "Halal chicken", "protein", [31, 0, 3.6]),
  pantryFood("plant-burger", "Plant-based burger", "protein", [17, 7, 13]),
  pantryFood("nut-free-granola", "Nut-free granola", "carb", [9, 64, 14]),
  pantryFood("kosher-hot-dog", "Kosher beef hot dog", "protein", [11, 3, 26]),
];

/** The claim-bearing pantry ids, for the claim spec. */
export const CLAIM_IDS = ["gf-pasta", "vegan-cheese", "halal-chicken", "plant-burger", "nut-free-granola",
  "kosher-hot-dog"] as const;
