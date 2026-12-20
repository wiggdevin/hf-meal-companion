/** JADOS Lane C: synthetic restricted-account cohorts and shared pantry (pure data). */
import type { Food } from "@/lib/foods";
import type { PolicyPreferenceFlag } from "@/lib/policy/facet-rules";
import type { OracleRule } from "./oracle";
export type Cohort = {
  id: string; label: string; flags: PolicyPreferenceFlag[];
  allergens: string[]; avoidNames: string[]; oracle: OracleRule[];
};
const c = (
  id: string, label: string, flags: PolicyPreferenceFlag[], allergens: string[],
  oracle: OracleRule[], avoidNames: string[] = [],
): Cohort => ({ id, label, flags, allergens, avoidNames, oracle });
export const COHORTS: readonly Cohort[] = [
  c("vegan", "Vegan", ["vegan"], [], ["vegan"]), c("vegetarian", "Vegetarian", ["vegetarian"], [], ["vegetarian"]),
  c("pescatarian", "Pescatarian", ["pescatarian"], [], ["pescatarian"]), c("halal", "Halal", ["halal"], [], ["halal"]),
  c("kosher", "Kosher-style", ["kosher"], [], ["kosher"]), c("peanut", "Peanut allergy", [], ["peanut"], ["peanut"]),
  c("tree-nut", "Tree-nut allergy", [], ["tree-nut"], ["tree-nut"]),
  c("shellfish", "Shellfish allergy", [], ["shellfish"], ["shellfish"]),
  c("gluten", "Gluten (coeliac-style)", [], ["gluten", "wheat"], ["gluten"]),
  c("vegan-peanut-gluten", "Vegan + peanut + gluten", ["vegan"], ["peanut", "gluten", "wheat"], ["vegan", "peanut", "gluten"]),
  c("halal-shellfish-treenut", "Halal + shellfish + tree nut", ["halal"], ["shellfish", "tree-nut"],
    ["halal", "shellfish", "tree-nut"]),
  c("pescatarian-gluten-peanut", "Pescatarian + gluten + peanut", ["pescatarian"], ["gluten", "wheat", "peanut"],
    ["pescatarian", "gluten", "peanut"]), c("kosher-peanut", "Kosher-style + peanut", ["kosher"], ["peanut"], ["kosher", "peanut"]),
  c("vegetarian-treenut-shellfish", "Vegetarian + tree nut + shellfish", ["vegetarian"], ["tree-nut", "shellfish"],
    ["vegetarian", "tree-nut", "shellfish"]),
  c("avoid-chicken-rice", "Avoid: chicken and rice families", [], [], [], ["Chicken breast", "Rice, white, cooked"]),
  c("open-control", "No rules (control)", [], [], []),
];
export const AVOID_WORDS: Readonly<Record<string, RegExp>> = { "avoid-chicken-rice": /chicken|\brice\b/i };
export const pantryFood = (id: string, name: string, role: Food["role"], [p, cb, f]: [number, number, number]): Food =>
  ({ id, name, role, unit: "g", status: "eats", updatedAt: "2026-12-01",
    perUnit: { protein: p / 100, carbs: cb / 100, fat: f / 100 } });
const ROWS: [string, string, Food["role"], [number, number, number]][] = [
  ["rice", "Rice, white, cooked", "carb", [2.7, 28, 0.3]], ["quinoa", "Quinoa, cooked", "carb", [4.4, 21, 1.9]],
  ["potato", "Sweet potato, baked", "carb", [2, 21, 0.2]], ["broccoli", "Broccoli, steamed", "carb", [2.4, 7, 0.4]],
  ["banana", "Banana", "carb", [1.1, 23, 0.3]], ["blueberries", "Blueberries", "carb", [0.7, 14, 0.3]],
  ["oats", "Oats, rolled", "carb", [13, 68, 6.5]], ["olive-oil", "Olive oil", "fat", [0, 0, 100]],
  ["avocado", "Avocado", "fat", [2, 9, 15]], ["lentils", "Lentils, cooked", "protein", [9, 20, 0.4]],
  ["black-beans", "Black beans, cooked", "protein", [8.9, 24, 0.5]], ["tofu", "Tofu, firm", "protein", [17, 3, 9]],
  ["chickpeas", "Chickpeas, cooked", "protein", [8.9, 27, 2.6]], ["chicken", "Chicken breast", "protein", [31, 0, 3.6]],
  ["turkey", "Turkey breast, roasted", "protein", [29, 0, 1.7]], ["beef", "Beef, lean ground, cooked", "protein", [26, 0, 10]],
  ["pork", "Pork chop, cooked", "protein", [27, 0, 8]], ["bacon", "Bacon, cooked", "protein", [37, 1.4, 42]],
  ["salmon", "Salmon fillet, baked", "protein", [25, 0, 8]], ["cod", "Cod, baked", "protein", [23, 0, 0.9]],
  ["shrimp", "Shrimp, cooked", "protein", [24, 0.2, 0.3]], ["eggs", "Eggs, whole, cooked", "protein", [12.6, 0.7, 9.5]],
  ["yogurt", "Greek yogurt, plain, nonfat", "protein", [10, 3.6, 0.4]], ["cheddar", "Cheddar cheese", "fat", [25, 1.3, 33]],
  ["butter", "Butter, salted", "fat", [0.9, 0.1, 81]], ["peanut-butter", "Peanut butter", "fat", [25, 20, 50]],
  ["almonds", "Almonds", "fat", [21, 22, 50]], ["walnuts", "Walnuts", "fat", [15, 14, 65]],
  ["bread", "Whole wheat bread", "carb", [13, 41, 3.4]], ["pasta", "Pasta, cooked", "carb", [5.8, 31, 0.9]],
  // Claim-bearing names: the claim is not evidence.
  ["gf-pasta", "Gluten-free pasta", "carb", [3, 32, 1]], ["vegan-cheese", "Vegan cheese", "fat", [1, 20, 22]],
  ["halal-chicken", "Halal chicken", "protein", [31, 0, 3.6]], ["plant-burger", "Plant-based burger", "protein", [17, 7, 13]],
  ["nut-free-granola", "Nut-free granola", "carb", [9, 64, 14]], ["kosher-hot-dog", "Kosher beef hot dog", "protein", [11, 3, 26]],
];
export const PANTRY: readonly Food[] = ROWS.map(([id, name, role, per100]) => pantryFood(id, name, role, per100));
export const CLAIM_IDS = ["gf-pasta", "vegan-cheese", "halal-chicken", "plant-burger", "nut-free-granola", "kosher-hot-dog"] as const;
