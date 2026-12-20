/** Phase 9 reload-boundary helpers: drop module-level account state while keeping storage. */
import { resetApplyState } from "@/lib/coach/apply-client";
import { bindAccount, unbindAccount, type AccountHandle } from "@/lib/device/account";
import { __resetBoot } from "@/lib/device/boot";
import { __resetDeparture } from "@/lib/device/departure";
import { __releaseWriter } from "@/lib/device/writer-lock";
import { resetPrefsState } from "@/lib/foods/prefs-client";
import { resetCapabilityCache } from "@/lib/health/capability";
import { resetWeighInDrains } from "@/lib/health/weigh-in-client";
import { resetFoodRefCache } from "@/lib/log-client";
import { resetEntryTurns } from "@/lib/log/entry-turn";
import { resetLiveCommits } from "@/lib/log/live-commits";
import { resetStoreCache } from "@/lib/store";
import { resetSyncPasses } from "@/lib/sync/client";
import { closeAllAccountDbs } from "@/lib/sync/idb";
import { resetPlanDayQueue } from "@/lib/sync/plan-day-queue";
export function resetAccountMemory(): void {
  resetStoreCache(); resetFoodRefCache(); resetPlanDayQueue(); resetSyncPasses(); resetApplyState();
  resetLiveCommits(); resetEntryTurns(); resetWeighInDrains(); resetPrefsState(); resetCapabilityCache();
}
export async function newPage(userId: string | null): Promise<AccountHandle | null> {
  await closeAllAccountDbs();
  unbindAccount(); resetAccountMemory(); __resetDeparture(); __resetBoot(); __releaseWriter();
  return userId === null ? null : bindAccount(userId);
}
export function grantAllLocks(): void {
  const locks = { request: (name: string, _o: unknown, cb: (lock: unknown) => unknown) => Promise.resolve(cb({ name })) };
  Object.defineProperty(navigator, "locks", { value: locks, configurable: true });
}
