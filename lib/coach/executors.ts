import type { StoredAllergenEvidence } from "@/lib/policy/allergens";
import type { ComposedMeal } from "@/lib/coach/compose";
import type { CoachDraft, SlotId } from "@/lib/coach/types";
import type { ToolName } from "@/lib/coach/registry";
import type { LookupToolResult } from "@/lib/coach/lookup-types";
import type { RecipeCandidate } from "@/lib/recipe-catalog/types";

export type SuggestInput = {
  kind: "meal" | "snack" | "recipe"; count?: number; slot?: SlotId; fitRemaining?: boolean; wish?: string;
  date?: string; plateTitles?: boolean; proteinFirst?: boolean; maxMinutes?: number;
  onHandOnly?: boolean; sizeScale?: number; novelty?: boolean; excludeIds?: readonly string[];
};
export type RecipeSuggestionResult = { candidates: RecipeCandidate[]; noResultReasons: string[]; exactMatch?: boolean };
export type GutRow = { local_date: string; state: string; note: string | null };
export type FavorClearance = "allowed" | "avoid" | "unverified" | "refused";
export type ComposeArgs = { wish: string; slot?: string; servings?: number };
export type FoodHit = {
  foodRefId: string | null; name: string; brand: string | null; kcalPer100g: number | null; prefStatus: "eats" | "avoid" | null;
  catalogFoodRevisionId?: number | null; foodKey?: string;
  proteinPer100g?: number | null; carbsPer100g?: number | null; fatPer100g?: number | null;
  allergenTags?: string[] | null; allergenEvidence?: Readonly<Record<string, StoredAllergenEvidence>>;
  checkedAllergens?: readonly string[]; ingredientsText?: string | null; ingredientsTextIsLabel?: boolean;
  category?: string[] | null; rowRead?: true; portionGrams?: number | null; portionLabel?: string | null; packaged?: boolean;
  /** The search itself blocks this food, also by a diet choice from the setup. */
  blocked?: boolean;
  /** The search could not check this food against the food rules. */
  unverified?: true;
  favor?: FavorClearance;
  /** One of the person's own foods with this name is on Avoid. */
  nameAvoided?: true;
};
export type ExecutorPorts = {
  dayTotals: (userId: string, date: string) => Promise<unknown>;
  weekTotals: (userId: string, weekStart: string) => Promise<unknown>;
  activeTargets: (userId: string) => Promise<unknown>;
  latestEstimate: (userId: string) => Promise<unknown>;
  searchFoods: (userId: string, query: string, limit: number, signal?: AbortSignal) => Promise<FoodHit[]>;
  getConstraints: (userId: string) => Promise<unknown>;
  clearFavors?: (userId: string, hits: FoodHit[], profile: unknown) => Promise<FoodHit[]>;
  recentGut: (userId: string, days: number) => Promise<GutRow[]>;
  dayPlan: (userId: string, date: string) => Promise<unknown>;
  dayEntries: (userId: string, date: string) => Promise<unknown>;
  recipes: (userId: string, query?: string) => Promise<unknown>;
  compose: (userId: string, args: ComposeArgs) => Promise<ComposedMeal>;
  suggest: (userId: string, args: SuggestInput) => Promise<ComposedMeal[] | RecipeSuggestionResult>;
  lookup: (userId: string, subject: string) => Promise<LookupToolResult>;
  newDraftId: () => string;
  skipPreview?: (userId: string, date: string, slot: string) => Promise<unknown>;
  bodyDays: (userId: string, range: { from: string; to: string }) => Promise<unknown>;
  training: (userId: string, range: { from: string; to: string }) => Promise<unknown>;
  shopping: (userId: string) => Promise<unknown>;
  busyTimes?: (userId: string, days: { from: string; to: string }) => Promise<unknown>;
};
export type Executor = (userId: string, args: unknown) => Promise<unknown>;
export type DraftResult = { draft: CoachDraft | null; dropped: string[] };
export const DEFAULT_GUT_DAYS = 14, DEFAULT_SEARCH_LIMIT = 5;

export function makeExecutors(ports: ExecutorPorts): Record<ToolName, Executor> {
  return {
    get_day: (u, a) => ports.dayTotals(u, (a as { date: string }).date),
    get_week_totals: (u, a) => ports.weekTotals(u, (a as { weekStart: string }).weekStart),
    get_targets: (u) => ports.activeTargets(u),
    get_expenditure_status: (u) => ports.latestEstimate(u),
    search_foods: async (u, a) => {
      const { query, limit, intent } = a as { query: string; limit?: number; intent?: string };
      const hits = await ports.searchFoods(u, query, limit ?? DEFAULT_SEARCH_LIMIT);
      return intent === "eats" && ports.clearFavors ? ports.clearFavors(u, hits, await ports.getConstraints(u).catch(() => null)) : hits;
    },
    get_constraints: (u) => ports.getConstraints(u),
    get_recent_gut_log: (u, a) => ports.recentGut(u, (a as { days?: number }).days ?? DEFAULT_GUT_DAYS),
    compose_meal: (u, a) => ports.compose(u, a as ComposeArgs),
    suggest_options: (u, a) => ports.suggest(u, a as SuggestInput),
    get_recipes: (u, a) => ports.recipes(u, (a as { query?: string }).query),
    get_plan: (u, a) => ports.dayPlan(u, (a as { date: string }).date),
    get_entries: (u, a) => ports.dayEntries(u, (a as { date: string }).date),
    lookup: (u, a) => ports.lookup(u, (a as { subject: string }).subject),
    preview_skip: async (u, a) => {
      const { date, slot } = a as { date: string; slot: string };
      return ports.skipPreview ? ports.skipPreview(u, date, slot) : { ok: false, reason: "Skip previews are not available here." };
    },
    get_body_days: (u, a) => ports.bodyDays(u, a as { from: string; to: string }),
    get_training: (u, a) => ports.training(u, a as { from: string; to: string }),
    get_shopping: (u) => ports.shopping(u),
    get_busy_times: async (u, a) => ports.busyTimes ? ports.busyTimes(u, a as { from: string; to: string }) : { ok: false, reason: "Their calendar cannot be read here." },
    draft_log_entry: async (u, a): Promise<DraftResult> => {
      const { slot, items: rows } = a as { slot: string; items: { name: string; grams: number }[] };
      const items: CoachDraft["items"] = [], dropped: string[] = [];
      for (const row of rows) {
        const [hit] = await ports.searchFoods(u, row.name, 1);
        if (!hit || hit.foodRefId === null) dropped.push(row.name);
        else items.push({ foodRefId: hit.foodRefId, name: row.name, grams: row.grams, catalogFoodRevisionId: null });
      }
      return items.length === 0 ? { draft: null, dropped } : { draft: { draftId: ports.newDraftId(), slot, items }, dropped };
    },
  };
}
