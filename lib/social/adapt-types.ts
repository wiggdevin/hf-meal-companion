export type AdaptMacros = { kcal: number | null; proteinG: number | null; carbsG: number | null; fatG: number | null };
export type AdaptReplacement = { foodRefId: string; foodDbId?: string | null; name: string; grams: number; nutrition: AdaptMacros };
export type AdaptIngredientStatus = "pass" | "blocked";
export type AdaptIngredientReasonCode = "avoid" | "policy" | "ambiguous" | "missing_nutrition" | "missing_grams" | "unverified";
export type AdaptIngredientPreview = {
  seq: number; name: string; foodDbId?: string | null; foodRefId?: string | null; grams: number | null;
  status: AdaptIngredientStatus; reasonCode: AdaptIngredientReasonCode | null; reason: string | null;
  nutrition: AdaptMacros | null; replacements: AdaptReplacement[];
};
export type AdaptPreviewResponse = {
  postId: string; title: string; servings: number; creator: { handle: string; displayName: string }; steps: string[];
  rulesToken: { rulesVersion: number; evidenceVersion: number }; before: AdaptMacros;
  ingredients: AdaptIngredientPreview[]; minIngredientsToOmit: 2;
  /** Which recipe this is. The author can change it at any time, and the choices go by the place of an ingredient. */
  recipeKey: string;
};
export type AdaptChoiceInput =
  | { seq: number; action: "keep" }
  | { seq: number; action: "replace"; foodRefId: string }
  | { seq: number; action: "omit" };
export type AdaptSaveRequest = {
  requestId: string; rulesToken: { rulesVersion: number; evidenceVersion: number }; choices: AdaptChoiceInput[]; recipeKey?: string;
};
export type AdaptSaveResponse = {
  ok: true; idempotent: boolean;
  recipe: {
    recipeId: string; revisionId: string; name: string; ingredientCount: number; adapted: true;
    attribution: { postId: string; handle: string; displayName: string }; nutrition: AdaptMacros;
  };
};

const MACRO_KEYS = ["kcal", "proteinG", "carbsG", "fatG"] as const;
const round2 = (v: number): number => Math.round(v * 100) / 100;
/** For one of `servings`. */
function sumMacros(items: readonly (AdaptMacros | null)[], servings: number): AdaptMacros {
  const out: AdaptMacros = { kcal: null, proteinG: null, carbsG: null, fatG: null };
  if (items.length === 0) return out;
  for (const key of MACRO_KEYS) {
    let total = 0; let unknown = false;
    for (const item of items) {
      const value = item?.[key];
      if (typeof value !== "number" || !Number.isFinite(value)) { unknown = true; break; }
      total += value;
    }
    out[key] = unknown ? null : round2(total / servings);
  }
  return out;
}
export const computeBeforeMacros = (ingredients: readonly AdaptIngredientPreview[], servings = 1): AdaptMacros =>
  sumMacros(ingredients.map((ing) => ing.nutrition), servings);
export function computeAfterMacros(
  ingredients: readonly AdaptIngredientPreview[], choices: ReadonlyMap<number, AdaptChoiceInput>, servings = 1,
): AdaptMacros {
  const active: (AdaptMacros | null)[] = [];
  for (const ing of ingredients) {
    const choice = choices.get(ing.seq);
    if (choice?.action === "omit") continue;
    active.push(choice?.action === "replace"
      ? (ing.replacements.find((r) => r.foodRefId === choice.foodRefId)?.nutrition ?? null) : ing.nutrition);
  }
  return sumMacros(active, servings);
}
export function canOmitIngredient(
  ingredients: readonly AdaptIngredientPreview[], choices: ReadonlyMap<number, AdaptChoiceInput>, seq: number, minRemaining = 2,
): boolean {
  if (choices.get(seq)?.action === "omit") return true;
  let kept = 0;
  for (const ing of ingredients) if (ing.seq !== seq && choices.get(ing.seq)?.action !== "omit") kept += 1;
  return kept >= minRemaining;
}
export function isAdaptSaveReady(
  ingredients: readonly AdaptIngredientPreview[], choices: ReadonlyMap<number, AdaptChoiceInput>, minRemainingToOmit = 2,
): boolean {
  if (ingredients.length === 0) return false;
  let omitted = 0; let kept = 0;
  for (const ing of ingredients) {
    const choice = choices.get(ing.seq);
    if (choice?.action === "omit") { omitted += 1; continue; }
    kept += 1;
    if (choice?.action === "replace") {
      if (!ing.replacements.some((r) => r.foodRefId === choice.foodRefId)) return false;
    } else if (ing.status !== "pass") return false;
  }
  return kept > 0 && (omitted === 0 || kept >= minRemainingToOmit);
}
export function formatAdaptedRecipeName(title: string, creatorHandle: string): string {
  const cleanTitle = title.trim() || "Adapted meal";
  const cleanHandle = creatorHandle.trim().replace(/^@+/, "");
  const suffix = cleanHandle ? ` (Adapted from @${cleanHandle})` : " (Adapted)";
  const maxLen = Math.max(1, 120 - suffix.length);
  const clipped = cleanTitle.length > maxLen ? `${cleanTitle.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…` : cleanTitle;
  return `${clipped}${suffix}`;
}
