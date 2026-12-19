/** Project normalized `plan_days` mirror rows onto Today's legacy store under per-date serialization. */
import { serializePlanDay } from "./plan-day-queue";
import { withPlanAuthority } from "./plan-authority";
import { assertCurrent, type AccountHandle } from "@/lib/device/account";
import { loadStore, saveStoreFor } from "@/lib/store";
import { META_STORE, openAccountDb, OUTBOX_STORE, type OutboxOp } from "./idb";
import { recordPullHold } from "./row-queue";
import { planDayFields, planDayProjectionSchema } from "./plan-days-schema";
import type { ChangeRow } from "./types";

export const applyPulledPlanDay = (h: AccountHandle, change: ChangeRow): Promise<boolean> =>
  serializePlanDay(change.entity_key, () => applyPlanDay(h, change, true));

export const applyReplayedPlanDay = (h: AccountHandle, change: ChangeRow): Promise<boolean> =>
  serializePlanDay(change.entity_key, () => applyPlanDay(h, change, false));

export const projectMirroredPlanDay = (h: AccountHandle, date: string): Promise<void> =>
  serializePlanDay(date, async () => {
    const db = await openAccountDb(h);
    const parsed = planDayProjectionSchema.safeParse((await db.get("plan_days", date)) ?? null);
    assertCurrent(h);
    if (!parsed.success) return;
    const store = loadStore();
    const day = withPlanAuthority({ ...store.days[date], date, ...planDayFields(parsed.data) });
    saveStoreFor(h, { ...store, days: { ...store.days, [date]: day } }, { silent: true });
  });

async function applyPlanDay(h: AccountHandle, change: ChangeRow, hold: boolean): Promise<boolean> {
  const parsed = planDayProjectionSchema.safeParse(change.current ?? {});
  if (!parsed.success) {
    console.warn(`sync: skipping malformed plan day ${change.entity_key}`);
    return false;
  }
  const db = await openAccountDb(h);
  const tx = db.transaction(["plan_days", OUTBOX_STORE, META_STORE], "readwrite");
  const rows = tx.objectStore("plan_days");
  const [pending, mirror] = await Promise.all([
    tx.objectStore(OUTBOX_STORE).getAll() as Promise<OutboxOp[]>,
    rows.get(change.entity_key),
  ]);
  assertCurrent(h);
  if (pending.some((op) => op.entity === "plan_days" && op.entity_id === change.entity_key)) {
    if (hold) await recordPullHold(tx.objectStore(META_STORE), change);
    await tx.done;
    return true;
  }
  if (typeof mirror?.rev === "number" && mirror.rev > change.rev) { await tx.done; return true; }
  if (change.current === null) await rows.delete(change.entity_key);
  else await rows.put(change.current, change.entity_key);
  const store = loadStore();
  const day = withPlanAuthority({ ...store.days[change.entity_key], date: change.entity_key, ...planDayFields(parsed.data) });
  saveStoreFor(h, { ...store, days: { ...store.days, [change.entity_key]: day } }, { silent: true });
  await tx.done;
  return true;
}
