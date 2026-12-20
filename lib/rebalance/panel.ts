// Data contract assembling the read-only Rebalance panel from balance + classify outputs.
import type { PanelSlot } from "@/lib/plan/panel-slots";
import type { ResolvedDay, SlotId } from "@/lib/types";
import { isIntakeKnown, type DayBalance, type IntakeEvidence } from "./balance";
import type { PanelState, PanelStateName } from "./classify";

export type PanelCopyKey = Exclude<PanelStateName, "hidden">;
export type RebalancePanelCard = { slot: SlotId; label: string; time: string; kcal: number; status: "missed" | "remaining"; highlight: boolean };
export type RebalancePanelNumbers = {
  targetKcal: number | null; recordedKcal: number; leftKcal: number | null; plannedKcal: number | null;
  intake: Omit<IntakeEvidence, "recordedKcal">; proteinTargetG: number | null; proteinConsumedG: number | null;
};
export type RebalancePanel =
  | { show: false }
  | { show: true; state: PanelCopyKey; tone: "quiet" | "nudge"; copyKey: PanelCopyKey; numbers: RebalancePanelNumbers; cards: RebalancePanelCard[] };

const NUDGE_STATES: ReadonlySet<PanelCopyKey> = new Set(["under", "over", "spent"]);
const EMPTY_INTAKE: Omit<IntakeEvidence, "recordedKcal"> = { status: "incomplete", estimatedSlots: 0, unknownSlots: 0, unknownItems: 0, unknownEntries: 0, partial: false };
export const toneFor = (state: PanelCopyKey): "quiet" | "nudge" => (NUDGE_STATES.has(state) ? "nudge" : "quiet");
const cardFor = (s: PanelSlot, status: "missed" | "remaining", hi: ReadonlySet<SlotId>): RebalancePanelCard =>
  ({ slot: s.slot, label: s.label, time: s.time, kcal: Math.round(s.macros.kcal), status, highlight: hi.has(s.slot) });

export function buildRebalancePanel(panelState: PanelState, balance: DayBalance | null, day: ResolvedDay | null = null): RebalancePanel {
  if (panelState.state === "hidden") return { show: false };
  const state = panelState.state as PanelCopyKey;
  const hi = new Set(panelState.highlights);
  const cards = balance ? [...balance.missed.map((s) => cardFor(s, "missed", hi)), ...balance.remaining.map((s) => cardFor(s, "remaining", hi))] : [];
  const known = balance !== null && isIntakeKnown(balance);
  const { recordedKcal: _r, ...intake } = balance?.intake ?? { recordedKcal: 0, ...EMPTY_INTAKE };
  void _r;
  return {
    show: true, state, tone: toneFor(state), copyKey: state, cards,
    numbers: {
      targetKcal: balance?.targetKcal ?? null, recordedKcal: balance?.intake.recordedKcal ?? 0,
      leftKcal: known ? (balance as Extract<DayBalance, { intake: { status: "complete" } }>).left : null,
      plannedKcal: known ? (balance as Extract<DayBalance, { intake: { status: "complete" } }>).planned : null,
      intake, proteinTargetG: day?.targets?.protein ?? null, proteinConsumedG: known ? day?.consumed.protein ?? null : null,
    },
  };
}
