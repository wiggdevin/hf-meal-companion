/** Account-scoped IndexedDB copy of the meal snapshot (v2 closed / v3 open) and eligible set. */
import { currentAccountOrNull, type AccountHandle } from "@/lib/device/account";
import { onFoodRulesChanged } from "@/lib/foods/rules-epoch";
import { snapshotUsable, type MealSnapshotV2 } from "@/lib/meals/snapshot";
import { snapshotV3Usable, type MealSnapshotV3 } from "@/lib/meals/snapshot-v3";
import type { EligibleFoods } from "@/lib/server/eligible-foods";
import { deleteMeta, forgetMealSnapshot, getMeta, MEAL_SNAPSHOT_KEY, mealSnapshotEpoch, putMealSnapshotIfCurrent,
  settleSnapshotForget } from "@/lib/sync/idb";

export { MEAL_SNAPSHOT_KEY };
export type StoredMealSnapshot = {
  snapshot: MealSnapshotV2 | MealSnapshotV3; eligible: EligibleFoods; epoch: number; boundary?: number | null;
  build?: string;
};
// Food rules ship with the app, so a copy saved by another build is not used.
const appBuild = () => process.env.NEXT_PUBLIC_BUILD_SHA ?? "";

export async function snapshotEpoch(h: AccountHandle): Promise<number> {
  try { await settleSnapshotForget(h); return await mealSnapshotEpoch(h); } catch { return -1; }
}

export async function invalidateMealSnapshot(h: AccountHandle | null = currentAccountOrNull()): Promise<void> {
  if (h) await forgetMealSnapshot(h).catch(() => undefined);
}

onFoodRulesChanged(() => { void invalidateMealSnapshot(); });

export async function saveMealSnapshot(
  h: AccountHandle, snapshot: MealSnapshotV2 | MealSnapshotV3, eligible: EligibleFoods,
  epoch: number, boundary?: number | null,
): Promise<"stored" | "stale" | "skipped"> {
  if (snapshot.accountId !== h.userId || epoch < 0) return "skipped";
  await settleSnapshotForget(h).catch(() => undefined);
  return (await putMealSnapshotIfCurrent(h, { snapshot, eligible, epoch, boundary, build: appBuild() }, epoch)) ? "stored" : "stale";
}

export async function readMealSnapshot(h: AccountHandle, now: number = Date.now()): Promise<StoredMealSnapshot | null> {
  await settleSnapshotForget(h).catch(() => undefined);
  let record: StoredMealSnapshot | undefined;
  let epoch: number;
  try {
    record = await getMeta<StoredMealSnapshot>(h, MEAL_SNAPSHOT_KEY);
    epoch = await mealSnapshotEpoch(h);
  } catch { return null; }
  if (!record || typeof record !== "object" || !record.snapshot || !record.eligible) return null;
  if (record.snapshot.accountId !== h.userId) {
    void deleteMeta(h, MEAL_SNAPSHOT_KEY).catch(() => undefined);
    return null;
  }
  const usable = record.snapshot.schemaVersion === 3
    ? snapshotV3Usable(record.snapshot, h.userId, now) : snapshotUsable(record.snapshot, h.userId, now);
  return record.epoch === epoch && record.build === appBuild() && usable ? record : null;
}
