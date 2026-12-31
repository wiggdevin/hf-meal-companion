/** Offline label/help dictionary for allergen and banned-category keys (never account rules). */
import type { PolicyCategoryKey } from "@/lib/catalog/category-map";
export type RuleLabel = { label: string; help: string };
export const ALLERGEN_LABELS: Record<string, RuleLabel> = {
  gluten: { label: "Gluten", help: "Wheat, barley, rye and anything made from them." },
  dairy: { label: "Dairy", help: "Milk, cheese, yoghurt, butter and milk solids." },
  egg: { label: "Egg", help: "Whole egg, egg white and egg used as a binder." },
  soy: { label: "Soy", help: "Soybeans, soy sauce, tofu, edamame and soy protein." },
  peanut: { label: "Peanut", help: "Peanuts, peanut butter and peanut oil." },
  "tree-nut": { label: "Tree nuts", help: "Almond, cashew, walnut, pecan and the rest." },
  shellfish: { label: "Shellfish", help: "Prawns, crab, lobster, mussels and clams." },
  fish: { label: "Fish", help: "Finned fish, fish sauce and anchovy." },
  sesame: { label: "Sesame", help: "Sesame seeds, tahini and sesame oil." },
  // Retired label retained so legacy rows render nicely with a Remove button.
  apple: { label: "Apple", help: "Apple, applesauce and apple in processed fruit purées." },
};
const RETIRED_ALLERGEN_KEYS = new Set(["apple"]);
export const ALLERGEN_KEYS = Object.keys(ALLERGEN_LABELS).filter((key) => !RETIRED_ALLERGEN_KEYS.has(key));
export const CATEGORY_LABELS: Record<PolicyCategoryKey, RuleLabel> = {
  raw_cruciferous: { label: "Raw cruciferous vegetables", help: "Raw broccoli, cauliflower, cabbage, kale and Brussels sprouts." },
  raw_leafy_greens: { label: "Raw leafy greens", help: "Uncooked salad greens, spinach and rocket." },
  onion_garlic: { label: "Onion and garlic", help: "Onion, garlic, leek and shallot." },
  beans: { label: "Beans and pulses", help: "Beans, lentils, chickpeas and split peas." },
  simple_sugars: { label: "Simple sugars", help: "Honey, syrups, table sugar, agave and jam." },
};
export const CATEGORY_KEYS = Object.keys(CATEGORY_LABELS) as PolicyCategoryKey[];
/** The diet choices of the setup, by their stored names. */
export const DIET_LABELS: Record<string, string> = {
  vegetarian: "Vegetarian", vegan: "Vegan", pescatarian: "Pescatarian", no_pork: "No pork",
  no_beef: "No beef", halal: "Halal", kosher: "Kosher", no_shellfish: "No shellfish",
  no_eggs: "No eggs", no_soy: "No soy", no_peanuts: "No peanuts", low_fodmap: "Low FODMAP",
};
export const ruleLabel = (key: string): string =>
  ALLERGEN_LABELS[key]?.label ?? CATEGORY_LABELS[key as PolicyCategoryKey]?.label ?? key;
export const ruleHelp = (key: string): string =>
  ALLERGEN_LABELS[key]?.help ?? CATEGORY_LABELS[key as PolicyCategoryKey]?.help ?? "";
