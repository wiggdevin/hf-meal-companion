/** Single builder for Today's resolveDay inputs (accepted-recipe overlay + live ruleReviewReady). */
import { withAcceptedRecipeSelections } from "@/lib/recipes/accepted-overlay";
import type { AcceptedRecipeSelection } from "@/lib/shopping/preview-contract";
import type { Store } from "@/lib/types";

export type TodayLive = {
  eligibleFoodIds?: ReadonlySet<string>;
  accepted: { date: string; rows: readonly AcceptedRecipeSelection[] } | null;
  recipeAccessEnabled: boolean;
  ruleReviewReady: boolean;
};
export type TodayResolveInputs = {
  store: Store;
  args: [store: Store, date: string, waterCups: number, eligibleFoodIds: ReadonlySet<string> | undefined];
};

export function todayResolveInputs(store: Store, viewedDate: string, live: TodayLive): TodayResolveInputs {
  const selected = live.recipeAccessEnabled && live.accepted?.date === viewedDate
    ? withAcceptedRecipeSelections(store, live.accepted.rows) : store;
  const projected: Store = { ...selected, settings: { ...store.settings, ruleReviewReady: live.ruleReviewReady } };
  return { store: projected, args: [projected, viewedDate, 0, live.eligibleFoodIds] };
}
