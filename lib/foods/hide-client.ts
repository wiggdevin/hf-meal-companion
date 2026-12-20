/** Soft-delete / restore neutral foods in Foods › Other via `user_foods` sync tombstones. */
import type { Food } from "@/lib/foods";
import { accountHandle, assertCurrent, isCurrent } from "@/lib/device/account";
import { loadStore, saveStore } from "@/lib/store";
import { getRow } from "@/lib/sync/idb";
import { enqueueWithRow } from "@/lib/sync/outbox";

async function tombstone(food: Food, kind: "delete" | "restore"): Promise<boolean> {
  const h = accountHandle();
  const row = await getRow(h, "user_foods", food.id);
  assertCurrent(h);
  if (!row || typeof row.rev !== "number" || !Number.isSafeInteger(row.rev)) return false;
  const now = new Date().toISOString();
  await enqueueWithRow(h, { ...row, deleted_at: kind === "delete" ? now : null, rev: row.rev + 1, updated_at: now }, {
    op_id: crypto.randomUUID(), entity: "user_foods", entity_id: food.id,
    kind, base_rev: row.rev, payload: {}, client_ts: now,
  });
  if (!isCurrent(h)) return true;
  const store = loadStore();
  if (kind === "delete") {
    const { [food.id]: _hidden, ...foods } = store.foods;
    saveStore({ ...store, foods });
  } else {
    saveStore({ ...store, foods: { ...store.foods, [food.id]: { ...food, updatedAt: now } } });
  }
  return true;
}

export async function canHideFood(food: Food): Promise<boolean> {
  try {
    const row = await getRow(accountHandle(), "user_foods", food.id);
    return !!row && !row.deleted_at && typeof row.rev === "number" && Number.isSafeInteger(row.rev);
  } catch { return false; }
}
export const hideFood = (food: Food): Promise<boolean> => tombstone(food, "delete");
export const unhideFood = (food: Food): Promise<boolean> => tombstone(food, "restore");
