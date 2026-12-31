/** Plan-sheet quick-pick ordering, prompt builders and recipe-search mapping. Pure. */
import { cleanIngredients, dishTitle, MAX_PLAN_SKIPPED, skippedWish, type InspireResult, type PlanSource } from "@/lib/plan/inspire-types";
import type { RecipeSearch } from "@/lib/recipe-catalog/types";
import type { Macros } from "@/lib/types";

export const QUICK_PICKS = ["Choose for me", "High protein", "Ready in 15 min", "Something light", "Use what I have", "Surprise me"] as const;
export type QuickPick = (typeof QUICK_PICKS)[number];

export function rankPicks(slotTime: string, target: Macros | undefined, date: string): QuickPick[] {
  const hour = Number(slotTime.slice(0, 2));
  const weekday = new Date(`${date}T12:00:00`).getDay();
  const proteinShare = target && target.kcal > 0 ? (target.protein * 4) / target.kcal : 0;
  const score: Record<QuickPick, number> = {
    "Choose for me": 100, "High protein": proteinShare >= 0.3 ? 60 : 30,
    "Ready in 15 min": 25 + (hour >= 6 && hour < 10 ? 25 : 0) + (hour >= 17 && hour < 20 && weekday >= 1 && weekday <= 5 ? 20 : 0),
    "Something light": hour >= 20 || hour < 5 ? 50 : 10,
    "Use what I have": hour >= 11 && hour < 14 ? 35 : 20, "Surprise me": 15,
  };
  return [...QUICK_PICKS].sort((a, b) => score[b] - score[a]);
}

const NEED: Record<QuickPick, string> = {
  "Choose for me": "Start with my Favorites and pick what fits best.",
  "High protein": "Prioritize protein.",
  "Ready in 15 min": "Prefer meals I can make in 15 minutes or less.",
  "Something light": "Keep it light and easy to digest.",
  "Use what I have": "Use only foods already in my Favorites.",
  "Surprise me": "Try something I have not had recently, with some variety in flavour.",
};

export const notAgainList = (skipped: readonly string[]) =>
  skipped.map(skippedWish).filter((n): n is string => n !== null).slice(0, MAX_PLAN_SKIPPED);

const notAgain = (skipped: readonly string[]) =>
  notAgainList(skipped).length ? " Do not repeat any meal in the notAgain list of the PLAN SOURCE data." : "";

const ask = (label: string, slot: string, date: string, need: string, skipped: readonly string[]) =>
  `Suggest three meal options for ${label} (${slot}) on ${date} that fit my remaining macros. ${need}${notAgain(skipped)} Do not put a meal in the plan until I choose one.`;

export const pickPrompt = (pick: QuickPick, label: string, slot: string, date: string, skipped: readonly string[] = []) =>
  ask(label, slot, date, NEED[pick], skipped);

/** The wish ends its line, so that the emergency check reads "I took too much insulin" without the words of the sheet. */
export const wishPrompt = (wish: string, label: string, slot: string, date: string, skipped: readonly string[] = []) =>
  `${wish.trim()}\n— for ${label} (${slot}) on ${date}. Give me three options that fit my remaining macros.${notAgain(skipped)} Do not put a meal in the plan until I choose one.`;

export function inspirePrompt(found: InspireResult, label: string, slot: string, date: string, skipped: readonly string[] = []): string {
  const need = found.kind === "ingredients" || !dishTitle(found.title)
    ? "Build them mostly from the foods in the PLAN SOURCE data (my photo or recipe link)."
    : "Keep them close to the dish in the PLAN SOURCE data (my photo or recipe link), adjusted to my rules and macros.";
  return ask(label, slot, date, need, skipped);
}

export const inspireSource = (found: InspireResult): PlanSource =>
  ({ title: dishTitle(found.title), ingredients: cleanIngredients(found.ingredients) });

export type PlanAsk = { kind: "pick"; pick: QuickPick } | { kind: "wish"; wish: string } | { kind: "inspire"; found: InspireResult };

export function recipeSearchFor(askItem: PlanAsk): RecipeSearch | null {
  if (askItem.kind === "wish") return { query: askItem.wish };
  if (askItem.kind === "inspire") {
    const source = inspireSource(askItem.found);
    const query = source.title ?? source.ingredients.slice(0, 2).join(" ");
    return query ? { query } : null;
  }
  return askItem.pick === "Ready in 15 min" ? { query: "", maxMinutes: 15 } : { query: "" };
}

export const looksLikeUrl = (text: string) => /^https?:\/\/\S+$/i.test(text.trim());
