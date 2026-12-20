// Rebalance panel state machine; over/under decisions go through balanceOf only.
import type { SlotId } from "@/lib/types";
import { balanceOf, isIntakeKnown, type DayBalance } from "./balance";

export type PanelStateName = "hidden" | "no_target" | "incomplete_intake" | "spent" | "no_action" | "over" | "under" | "on_track";
export type PanelState = { state: PanelStateName; highlights: SlotId[] };
const NO_ACTION_WINDOW_MINUTES = 30;
const ids = (slots: readonly { slot: SlotId }[]) => slots.map((s) => s.slot);

export function classifyDay(viewedDate: string, today: string, balance: DayBalance | null): PanelState {
  if (viewedDate !== today) return { state: "hidden", highlights: [] };
  const target = balance?.targetKcal ?? null;
  if (!balance || target === null) return { state: "no_target", highlights: [] };
  const [missed, remaining] = [ids(balance.missed), ids(balance.remaining)];
  if (!isIntakeKnown(balance)) return { state: "incomplete_intake", highlights: missed };
  if (balanceOf(balance.intake.recordedKcal, target) === "over") return { state: "spent", highlights: remaining };
  if ((missed.length === 0 && remaining.length === 0) || balance.windowMinutes < NO_ACTION_WINDOW_MINUTES) return { state: "no_action", highlights: [] };
  const planned = balanceOf(balance.planned, target);
  if (planned === "over") return { state: "over", highlights: remaining };
  return planned === "under" ? { state: "under", highlights: [...missed, ...remaining] } : { state: "on_track", highlights: missed };
}
