import { isCurrent as isCurrentHandle, type AccountHandle } from "@/lib/device/account";
import { loadStore, saveStoreFor } from "@/lib/store";
import { openAccountDb, OUTBOX_STORE, type OutboxOp } from "./idb";
import { serializePlanDay } from "./plan-day-queue";
import { withPlanAuthority } from "./plan-authority";
import { planDayFields, planDayProjectionSchema } from "./plan-days-schema";

/** Recover cached `plan_days` rows when legacy store is lost and no local edit is pending. */
export async function restoreCachedPlanDays(
  h: AccountHandle, isCurrent: () => boolean = () => isCurrentHandle(h),
): Promise<number> {
  const db = await openAccountDb(h);
  const keys = await db.getAllKeys("plan_days");
  if (!isCurrentHandle(h)) return 0;
  let restored = 0;
  for (const key of keys) {
    if (!isCurrent()) break;
    if (typeof key !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(key)) continue;
    await serializePlanDay(key, async () => {
      if (!isCurrent()) return;
      const tx = db.transaction(["plan_days", OUTBOX_STORE], "readwrite");
      const [row, pending] = await Promise.all([
        tx.objectStore("plan_days").get(key),
        tx.objectStore(OUTBOX_STORE).getAll() as Promise<OutboxOp[]>,
      ]);
      if (!isCurrentHandle(h)) { await tx.done; return; }
      const parsed = planDayProjectionSchema.safeParse(row);
      if (isCurrent() && row?.user_id === h.userId && row.local_date === key && parsed.success
        && !pending.some((op) => op.entity === "plan_days" && op.entity_id === key)) {
        const store = loadStore();
        const current = store.days[key];
        if (!(current as { _normalizedPlan?: boolean } | undefined)?._normalizedPlan) {
          saveStoreFor(h, { ...store, days: { ...store.days, [key]: withPlanAuthority({ ...current, date: key, ...planDayFields(parsed.data) }) } }, { silent: true });
          restored += 1;
        }
      }
      await tx.done;
    });
  }
  return restored;
}
