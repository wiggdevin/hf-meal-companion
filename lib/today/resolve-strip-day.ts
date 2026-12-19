/** Resolves one strip day using Today's shared resolve-input builder. */
import { resolveDay } from "@/lib/resolve";
import { todayResolveInputs, type TodayLive } from "@/lib/today/resolve-inputs";
import type { Store } from "@/lib/types";

export const resolveStripDay = (store: Store, date: string, live?: TodayLive) =>
  resolveDay(...todayResolveInputs(store, date, live ?? {
    accepted: null, recipeAccessEnabled: false, ruleReviewReady: store.settings.ruleReviewReady === true,
  }).args);
