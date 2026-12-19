// Recorded kcal evidence using itemKcal and eatenEnergyBasis only (never display fallbacks).
import { dayHasPartialNutrition } from "@/lib/resolve";
import { itemKcal } from "@/lib/nutrients/energy";
import { sumMacros } from "@/lib/plan/slot-share";
import type { PanelSlot } from "@/lib/plan/panel-slots";
import type { ResolvedDay } from "@/lib/types";

export type IntakeStatus = "complete" | "estimated" | "incomplete";
export type IntakeEvidence = { recordedKcal: number; status: IntakeStatus; estimatedSlots: number; unknownSlots: number; unknownItems: number; unknownEntries: number; partial: boolean };
const countBasis = (slots: readonly PanelSlot[], basis: PanelSlot["eatenEnergyBasis"]) => slots.filter((s) => s.eatenEnergyBasis === basis).length;

export function intakeEvidence(day: ResolvedDay, slots: readonly PanelSlot[]): IntakeEvidence {
  let raw = slots.reduce((sum, s) => sum + (s.eatenEnergyBasis === "components" ? sumMacros(s.components).kcal : 0), 0);
  let [unknownItems, unknownEntries] = [0, 0];
  for (const entry of day.extras) {
    const items = entry.items ?? [];
    if (items.length === 0) unknownEntries += 1;
    for (const item of items) {
      const kcal = itemKcal(item.snapshot ?? {});
      if (kcal === null) unknownItems += 1;
      else raw += kcal;
    }
  }
  const [estimatedSlots, unknownSlots, partial] = [countBasis(slots, "estimate"), countBasis(slots, "unknown"), dayHasPartialNutrition(day)];
  const status: IntakeStatus = unknownSlots + unknownItems + unknownEntries > 0 || partial ? "incomplete" : estimatedSlots > 0 ? "estimated" : "complete";
  return { recordedKcal: Math.round(raw), status, estimatedSlots, unknownSlots, unknownItems, unknownEntries, partial };
}
