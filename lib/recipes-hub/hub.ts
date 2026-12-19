import type { CoachSuggestion } from "@/lib/coach/types";
import { RECIPE_MACROS, type RecipeCandidate, type RecipeMacroKey, type RecipeSearch } from "@/lib/recipe-catalog/types";
import type { Macros } from "@/lib/types";
import { illustrativeMealImage } from "@/lib/today/meal-art";
import { BALANCED_PLATE_IMAGE } from "@/lib/today/meal-art-rules";

export const HUB_CHIPS = ["Suggest a recipe", "High protein", "Under 30 min", "Comfort food", "Use what I have", "Build my own"] as const;
export type HubChip = (typeof HUB_CHIPS)[number];
export type AskChip = Exclude<HubChip, "Build my own">;
export type ServingFacts = { kcal: number | null; protein: number | null; carbs?: number | null; fat?: number | null };
export type MacroFact = { value: number | null; estimated: boolean };
export type Fit = { kind: "fits" } | { kind: "over"; by: number; macro: "kcal" | "fat" | "carbs" } | { kind: "unknown" };

const NEED: Record<AskChip, string> = {
  "Suggest a recipe": "Pick what fits best.", "High protein": "Prioritize protein.",
  "Under 30 min": "Only recipes ready in under 30 minutes.", "Comfort food": "Something comforting and hearty.",
  "Use what I have": "Use only foods already in my Favorites.",
};
const CHIP_SEARCH: Record<AskChip, RecipeSearch | null> = {
  "Suggest a recipe": { query: "", limit: 3 }, "Under 30 min": { query: "", maxMinutes: 30, limit: 3 },
  "High protein": null, "Comfort food": null, "Use what I have": null,
};
export const ASK_EXAMPLES = ["I feel like Italian…", "Something hearty, it’s cold", "How much lasagna can I have?", "I really want steak"] as const;
export const chipPrompt = (chip: AskChip) => `Suggest three recipes or meals I can have today that fit my remaining macros. ${NEED[chip]}`;
export const hubSearchFor = (ask: { chip: AskChip } | { wish: string }): RecipeSearch | null =>
  "wish" in ask ? { query: ask.wish.trim().slice(0, 120), limit: 3 } : CHIP_SEARCH[ask.chip];
export const exampleAt = (tick: number) => ASK_EXAMPLES[((tick % ASK_EXAMPLES.length) + ASK_EXAMPLES.length) % ASK_EXAMPLES.length];
export const remainingMacros = (day: { targets: Macros | null; consumed: Macros }): Macros | null =>
  !day.targets ? null : { kcal: Math.max(0, day.targets.kcal - day.consumed.kcal), protein: Math.max(0, day.targets.protein - day.consumed.protein), carbs: Math.max(0, day.targets.carbs - day.consumed.carbs), fat: Math.max(0, day.targets.fat - day.consumed.fat) };
export const remainingLine = (left: Macros | null) =>
  left ? `About ${Math.round(left.kcal)} kcal · ${Math.round(Math.min(left.protein, Math.floor(left.kcal / 4)))} g protein left today`
    : "Your targets appear once your profile is ready";

export const macroFacts = (recipe: Pick<RecipeCandidate, "nutritionPerServing">): Record<RecipeMacroKey, MacroFact> =>
  Object.fromEntries(RECIPE_MACROS.map((k) => {
    const ev = recipe.nutritionPerServing[k];
    const value = ev && ev.status !== "unknown" && typeof ev.value === "number" && Number.isFinite(ev.value) ? ev.value : null;
    return [k, { value, estimated: value !== null && ev?.status === "estimated" }];
  })) as Record<RecipeMacroKey, MacroFact>;
export const servingFacts = (recipe: Pick<RecipeCandidate, "nutritionPerServing">): ServingFacts => {
  const read = (k: string) => { const v = recipe.nutritionPerServing[k]?.value; return typeof v === "number" && Number.isFinite(v) ? v : null; };
  return { kcal: read("kcal"), protein: read("protein"), carbs: read("carbs"), fat: read("fat") };
};
export function fitToday(facts: ServingFacts, left: Macros | null): Fit {
  if (!left || facts.kcal === null) return { kind: "unknown" };
  const limits = ["kcal", "fat", "carbs"] as const;
  for (const macro of limits) {
    const over = facts[macro] == null ? 0 : Math.round(facts[macro]! - left[macro]);
    if (over > 0) return { kind: "over", by: over, macro };
  }
  return limits.every((m) => typeof facts[m] === "number") && facts.protein !== null ? { kind: "fits" } : { kind: "unknown" };
}
export const fitLabel = (fit: Fit) =>
  fit.kind === "fits" ? "Fits today" : fit.kind === "over" ? (fit.macro === "kcal" ? `~${fit.by} kcal over` : `~${fit.by} g ${fit.macro} over`) : null;
export const eatenStatement = (text: string): string | null => {
  const t = text.trim();
  const m = t && !t.endsWith("?") ? /^(?:i\s+(?:just\s+)?(?:had|ate)|log(?:\s+that)?)\s+(.+)$/i.exec(t) : null;
  return m ? m[1].replace(/[.!]+$/, "").trim() || null : null;
};
export const portionToLog = (suggestions: readonly CoachSuggestion[]) => {
  const sized = suggestions.filter((i) => i.verdict !== "blocked" && i.grams && i.grams > 0);
  return sized.length ? sized.slice(0, 4).map((i) => `${Math.round(i.grams!)} g ${i.name}`).join(", ") : null;
};
export const portionQuestion = (text: string) => /\bhow\s+(?:much|many|big)\b/i.test(text);
export const recipePhoto = (recipe: Pick<RecipeCandidate, "name" | "ingredients">) => {
  const byName = illustrativeMealImage(recipe.name, []);
  if (byName && byName !== BALANCED_PLATE_IMAGE) return byName;
  const byFoods = illustrativeMealImage(recipe.name, recipe.ingredients);
  return byFoods && byFoods !== BALANCED_PLATE_IMAGE ? byFoods : null;
};
