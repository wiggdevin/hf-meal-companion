"use client";

import { fly } from "@/components/single-flight";
import { isCurrent, type AccountHandle } from "@/lib/device/account";
import { countLogOnce } from "@/lib/today/count-log-once";
import type { SlotId, SlotOverride, StoredDay } from "@/lib/types";

export type CountLoggedPorts = {
  dayOf: (filed: string) => StoredDay | undefined;
  planFor: (filed: string) => { slots: { slot: string; meal?: { id: string } | null }[] };
  saveOverride: (filed: string, slotId: SlotId, override: SlotOverride) => Promise<unknown>;
  saveEaten: (filed: string, slotId: SlotId, at: string) => Promise<unknown>;
  onChanged: () => void;
  onFailed: (retry: () => void) => void;
};

/** Single-flight slot marking after a Plan panel log, reading the live store at execution time. */
export function countLogged(account: AccountHandle, slotId: SlotId, filed: string, ports: CountLoggedPorts): Promise<void> | null {
  return fly(`count-log:${account.userId}:${filed}:${slotId}`, async () => {
    if (!isCurrent(account)) return;
    const day = ports.dayOf(filed), plan = ports.planFor(filed);
    const outcome = await countLogOnce({
      eaten: Boolean(day?.eaten?.[slotId]), before: day?.itemOverrides?.[slotId],
      baseMealId: plan.slots.find((item) => item.slot === slotId)?.meal?.id ?? null,
    }, {
      isCurrent: () => isCurrent(account),
      saveOverride: (override) => ports.saveOverride(filed, slotId, override),
      saveEaten: (at) => ports.saveEaten(filed, slotId, at),
    });
    if (outcome === "stale" || !isCurrent(account)) return;
    ports.onChanged();
    if (outcome === "plan-kept" || outcome === "eaten-unsaved") {
      ports.onFailed(() => { void countLogged(account, slotId, filed, ports); });
    }
  });
}
