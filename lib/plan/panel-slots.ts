/** Adds stored-state `cleared` and `eatenEnergyBasis` fields for the Rebalance panel. Pure. */
import { slotHasOwnLog, storedEatenLines, undescribedEatenSlots } from "@/lib/plan/eaten-estimate";
import type { ResolvedDay, ResolvedSlot, StoredDay } from "@/lib/types";

type EatenEnergyBasis = "none" | "components" | "estimate" | "log" | "unknown";
export type PanelSlot = ResolvedSlot & { cleared: boolean; eatenEnergyBasis: EatenEnergyBasis };

export function eatenEnergyBasisOf(slot: ResolvedSlot, stored: StoredDay | undefined): EatenEnergyBasis {
  const id = slot.slot;
  if (!stored?.eaten?.[id]) return "none";
  if (storedEatenLines(stored, id) !== null) return "components";
  if (slotHasOwnLog(stored, id)) return "log";
  return slot.components.length === 0 && slot.macros.kcal > 0 && undescribedEatenSlots(stored, [id]).has(id) ? "estimate" : "unknown";
}

export const projectPanelSlots = (day: ResolvedDay, stored: StoredDay | undefined): PanelSlot[] =>
  day.slots.map((slot) => ({
    ...slot, cleared: stored?.itemOverrides?.[slot.slot]?.cleared === true, eatenEnergyBasis: eatenEnergyBasisOf(slot, stored),
  }));
