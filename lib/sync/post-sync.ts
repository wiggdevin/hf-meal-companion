/** Catch-up work licensed only after a successful `syncOnce(h)`. Independent tasks run concurrently. */
import type { AccountHandle } from "@/lib/device/account";
import type { Food } from "@/lib/foods";
import { resumeFavoriteMealMarks } from "@/lib/favorite-meals-client";
import { backfillFoodPrefs } from "@/lib/foods/prefs-client";
import { drainWorldOpenPending } from "@/lib/foods/world-open-client";
import { drainWeighIns } from "@/lib/health/weigh-in-client";
import { drainDeferredPicks } from "@/lib/log/picked-deferred";
import { refreshShoppingFocus } from "@/lib/shopping/focus-client";
import { retryPendingReconciles } from "@/lib/log/reconcile";
import { syncOnce } from "@/lib/sync/client";

export async function syncThenCatchUp(h: AccountHandle, foods: () => Record<string, Food>): Promise<void> {
  await syncOnce(h);
  await catchUpAfterSync(h, foods());
}

export async function catchUpAfterSync(h: AccountHandle, foods: Record<string, Food>): Promise<void> {
  void resumeFavoriteMealMarks(h, foods).catch(() => {});
  await Promise.allSettled([
    backfillFoodPrefs(h, foods),
    drainWeighIns(h),
    import("@/lib/training/sessions-client").then((t) => t.drainTrainingSessions(h)),
    import("@/lib/training/plan-sync").then((t) => t.syncTrainingPlan(h)),
    retryPendingReconciles(h),
    drainDeferredPicks(h),
    drainWorldOpenPending(h),
    refreshShoppingFocus(h),
  ]);
}
