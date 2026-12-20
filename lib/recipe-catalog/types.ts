// Shared wire contract for complete published recipes; values are revision-pinned.
export type PublicationState = "draft" | "published" | "withdrawn" | "superseded";
export type EvidenceState = "known" | "estimated" | "unknown";
export const RECIPE_MACROS = ["kcal", "protein", "carbs", "fat"] as const;
export type RecipeMacroKey = typeof RECIPE_MACROS[number];
export type RecipeEligibility = {
  status: "eligible" | "blocked" | "unknown";
  reasons: { code: string; message: string; ingredientSeq?: number }[];
};
export type RecipeNutrient = {
  value: number | null; status: EvidenceState; sourceRevisionId: number | null; sourceKey?: string | null;
};
export type RecipeIngredient = {
  seq: number; name: string; foodRefId: string | null; catalogFoodRevisionId: number | null;
  foodDbId?: string | null; quantity: number; unit: string; grams: number | null;
  state: "raw" | "cooked" | "as_purchased"; required: boolean; purchaseGrams: number | null;
  purchaseConversionStatus: EvidenceState; nutrition: Record<string, RecipeNutrient>;
  allergenEvidence: Record<string, "present" | "absent" | "unknown">;
  catalogFoodName?: string;
};
export type RecipeSource = {
  author: string; sourceUrl: string | null; rightsKind: "original" | "licensed" | "link_only";
  rightsRecord: string; sourceRevision: string; kitchenTested: boolean;
};
export type CatalogRecipe = {
  sourceKind: "shared"; recipeId: string; revisionId: string;
  publicationState: PublicationState; withdrawalReason: string | null;
  name: string; cuisine: string | null; dishTags: string[];
  activeMinutes: number | null; totalMinutes: number | null;
  effort: "none" | "minimal" | "standard"; servings: number;
  yieldGrams: number | null; yieldStatus: EvidenceState;
  minServingFraction: number; maxServingFraction: number;
  ingredients: RecipeIngredient[]; steps: { seq: number; text: string }[];
  nutritionPerServing: Record<string, RecipeNutrient>; source: RecipeSource;
};
export type RecipeCandidate = CatalogRecipe & {
  eligibility: RecipeEligibility;
  ruleMark?: import("@/lib/types").RuleMark | null;
  cost?: import("@/lib/shopping/recipe-cost-wire").RecipeCostWire;
  ruleMarkRulesKey?: string;
};
export type RecipeSearch = {
  query: string; cuisine?: string; maxMinutes?: number; effort?: CatalogRecipe["effort"];
  excludedFoodRefIds?: string[]; limit?: number; minProtein?: number;
  occasion?: "breakfast" | "lunch" | "dinner" | "snack";
};
