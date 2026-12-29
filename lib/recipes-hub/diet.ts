import type { RecipeCandidate, RecipeIngredient } from "@/lib/recipe-catalog/types";
import { dbFood } from "@/lib/food-db";
import { textNames } from "@/lib/policy/allergens";
import { absentAnimalFacets, classifyWholeFood } from "@/lib/policy/whole-foods";

export type DietFact = "high-protein" | "vegan" | "vegetarian" | "gluten-free" | "dairy-free"
  | "contains-gluten" | "contains-dairy";
export const HIGH_PROTEIN_SHARE = 0.3;

type NamedIngredient = Pick<RecipeIngredient, "name" | "foodDbId" | "foodRefId" | "catalogFoodRevisionId" | "catalogFoodName">;
const DIET_FACETS = {
  vegetarian: ["meat", "fish_seafood", "shellfish"],
  vegan: ["meat", "fish_seafood", "shellfish", "animal_product"],
} as const;
type DietClaim = keyof typeof DIET_FACETS;

const MEAT_WORDS = /\b(?:beef|pork|ham|bacon|prosciutto|salami|pepperoni|sausages?|chicken|turkey|duck|goose|lamb|mutton|veal|venison|bison|goat|meat|meatballs?|lard|tallow|suet|gelatin|gelatine|chorizo|pancetta|bone broth)\b/;
const VEGAN_WORDS = /\b(?:honey|beeswax|carmine|isinglass)\b/;

const namesOf = (ing: NamedIngredient) =>
  [ing.name, ing.foodDbId ? dbFood(ing.foodDbId)?.name : undefined, ing.catalogFoodName]
    .filter((name): name is string => Boolean(name?.trim()));

// Unloaded catalog descriptions or missing bundled ids block every diet/free-from badge.
const hasUnseenIdentity = (ing: NamedIngredient) =>
  Boolean((ing.foodDbId && !dbFood(ing.foodDbId))
    || ((ing.catalogFoodRevisionId != null || ing.foodRefId != null) && !ing.catalogFoodName?.trim()));

function allergenFact(recipe: Pick<RecipeCandidate, "ingredients">, key: string): "free" | "contains" | null {
  const evidence = recipe.ingredients.map((i) => i.allergenEvidence?.[key]);
  if (evidence.some((v) => v === "present")) return "contains";
  if (recipe.ingredients.some((i) => namesOf(i).some((n) => textNames(key, n)))) return null;
  if (recipe.ingredients.some(hasUnseenIdentity)) return null;
  return evidence.length && evidence.every((v) => v === "absent") ? "free" : null;
}

const LATER_CHEESES = /\b(?:provolone|camembert|gruyere|gruyère|emmental|pecorino|gorgonzola|asiago|havarti|manchego|muenster|halloumi)\b/g;

function nameRefutes(name: string, claim: DietClaim): boolean {
  const lower = name.toLowerCase();
  // A cheese added to the allergen words later must not turn "goat" from meat into milk.
  const milk = textNames("dairy", lower.replace(LATER_CHEESES, " "));
  const flesh = MEAT_WORDS.test(milk ? lower.replace(/\bgoat(?:'s)?\b/g, " ") : lower);
  if (flesh || textNames("fish", lower) || textNames("shellfish", lower)) return true;
  return claim === "vegan" && (textNames("dairy", lower) || textNames("egg", lower) || VEGAN_WORDS.test(lower));
}

function ingredientSupports(ing: NamedIngredient & Pick<RecipeIngredient, "allergenEvidence">, claim: DietClaim): boolean {
  const facets = DIET_FACETS[claim];
  const evidence = facets.map((f) => ing.allergenEvidence?.[f]);
  if (evidence.some((v) => v === "present") || hasUnseenIdentity(ing)) return false;
  const names = namesOf(ing);
  if (names.some((n) => nameRefutes(n, claim))) return false;
  let allClassify = names.length > 0;
  for (const name of names) {
    const match = classifyWholeFood({ foodName: name });
    if (!match) { allClassify = false; continue; }
    const ruledOut = new Set(absentAnimalFacets(match));
    if (!facets.every((f) => ruledOut.has(f))) return false;
  }
  return allClassify || evidence.every((v) => v === "absent");
}

function dietClaim(recipe: Pick<RecipeCandidate, "ingredients" | "dishTags">): DietClaim | null {
  if (!recipe.ingredients.length) return null;
  const tags = new Set(recipe.dishTags.map((t) => t.toLowerCase()));
  const ok = (c: DietClaim) => recipe.ingredients.every((i) => ingredientSupports(i, c));
  if (tags.has("vegan") && ok("vegan")) return "vegan";
  return (tags.has("vegan") || tags.has("vegetarian")) && ok("vegetarian") ? "vegetarian" : null;
}

export function recipeDietFacts(recipe: Pick<RecipeCandidate, "ingredients" | "dishTags" | "nutritionPerServing">): DietFact[] {
  const facts: DietFact[] = [];
  const kcal = recipe.nutritionPerServing.kcal?.value ?? null;
  const protein = recipe.nutritionPerServing.protein?.value ?? null;
  if (kcal && protein !== null && (protein * 4) / kcal >= HIGH_PROTEIN_SHARE) facts.push("high-protein");
  const diet = dietClaim(recipe);
  if (diet) facts.push(diet);
  const gluten = allergenFact(recipe, "gluten");
  const dairy = allergenFact(recipe, "dairy");
  if (gluten) facts.push(gluten === "free" ? "gluten-free" : "contains-gluten");
  if (dairy) facts.push(dairy === "free" ? "dairy-free" : "contains-dairy");
  return facts;
}
