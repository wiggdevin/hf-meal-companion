// Single kcal-vs-target predicate and balance snapshot for the read-only Rebalance panel.
import { slotHasOwnLog } from "@/lib/plan/eaten-estimate";
import type { PanelSlot } from "@/lib/plan/panel-slots";
import { targetDayFor } from "@/lib/targets/revision";
import type { ResolvedDay } from "@/lib/types";
import { intakeEvidence, type IntakeEvidence } from "./intake";
import { clockToMinutes, isMissedSlot, type PanelNow } from "./missed";

export type { IntakeEvidence, IntakeStatus } from "./intake";
export type { PanelNow } from "./missed";

export const BALANCE_TOLERANCE = { minKcal: 100, share: 0.05 } as const;
const EATING_END_FLOOR_MINUTES = 21 * 60 + 30;
export type Balance = "over" | "under" | "within";

export const toleranceFor = (targetKcal: number): number => Math.max(BALANCE_TOLERANCE.minKcal, Math.round(BALANCE_TOLERANCE.share * targetKcal));
export function balanceOf(kcal: number, targetKcal: number): Balance {
  const tol = toleranceFor(targetKcal);
  return kcal > targetKcal + tol ? "over" : kcal < targetKcal - tol ? "under" : "within";
}

type BalanceBase = { targetKcal: number | null; missed: PanelSlot[]; remaining: PanelSlot[]; eatingEndMinutes: number; windowMinutes: number };
type KnownDayBalance = BalanceBase & { intake: IntakeEvidence & { status: "complete" }; left: number | null; planned: number };
type UnknownDayBalance = BalanceBase & { intake: IntakeEvidence & { status: "estimated" | "incomplete" }; left: null; planned: null };
export type DayBalance = KnownDayBalance | UnknownDayBalance;

export const isIntakeKnown = (balance: DayBalance): balance is KnownDayBalance => balance.intake.status === "complete";
export const panelNow = (at: Date): PanelNow => ({ date: targetDayFor(at), minutes: at.getHours() * 60 + at.getMinutes() });
const isRemaining = (slot: PanelSlot, day: ResolvedDay) => !slot.eaten && !slot.cleared && (slot.meal !== null || !slotHasOwnLog(day, slot.slot));

export function dayBalance(day: ResolvedDay, slots: readonly PanelSlot[], now: PanelNow): DayBalance {
  const missed: PanelSlot[] = [];
  const remaining: PanelSlot[] = [];
  for (const slot of slots) {
    if (isMissedSlot(slot, day, now)) missed.push(slot);
    else if (isRemaining(slot, day)) remaining.push(slot);
  }
  const eatingEndMinutes = Math.max(EATING_END_FLOOR_MINUTES, ...slots.map((s) => clockToMinutes(s.time)));
  const targetKcal = day.targets?.kcal ?? null;
  const base = { targetKcal, missed, remaining, eatingEndMinutes, windowMinutes: eatingEndMinutes - now.minutes };
  const intake = intakeEvidence(day, slots);
  if (intake.status !== "complete") return { ...base, intake: { ...intake, status: intake.status }, left: null, planned: null };
  const remainingKcal = remaining.reduce((sum, s) => sum + s.macros.kcal, 0);
  return { ...base, intake: { ...intake, status: "complete" }, left: targetKcal === null ? null : targetKcal - intake.recordedKcal, planned: Math.round(intake.recordedKcal + remainingKcal) };
}
