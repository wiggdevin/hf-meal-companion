// Missed-slot predicate for the read-only Rebalance panel.
import { slotHasOwnLog } from "@/lib/plan/eaten-estimate";
import type { PanelSlot } from "@/lib/plan/panel-slots";
import type { ResolvedDay } from "@/lib/types";

export type PanelNow = { date: string; minutes: number };
export const MISSED_GRACE_MINUTES = 90;

export const clockToMinutes = (clock: string): number => { const [h, m] = clock.split(":").map(Number); return h * 60 + m; };
export const dayHasActivity = (day: ResolvedDay): boolean =>
  day.slots.some((s) => s.eaten) || day.isFloorDay || day.gut !== undefined || day.weightLb !== undefined || day.extras.length > 0;

export function isMissedSlot(slot: PanelSlot, day: ResolvedDay, now: PanelNow, graceMin = MISSED_GRACE_MINUTES): boolean {
  if (slot.eaten || slot.cleared || slotHasOwnLog(day, slot.slot) || !dayHasActivity(day)) return false;
  return day.date < now.date || (day.date === now.date && now.minutes >= clockToMinutes(slot.time) + graceMin);
}
