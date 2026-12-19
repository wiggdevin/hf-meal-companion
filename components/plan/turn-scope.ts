import { MEAL_SLOT_IDS, type CoachScope, type MealSlotId, type SlotId } from "@/lib/coach/types";

export type ComponentScope = Extract<CoachScope, { kind: "component" }>;
export type PlanTurnContract = "scope" | "legacy";
export const PLAN_TURN_CONTRACT: PlanTurnContract = "scope";
export type PlanTurnFields =
  | { scope: ComponentScope; now: string }
  | { surface: "plan"; now: string; planningSlot?: MealSlotId; planSlot?: MealSlotId };

const isMealSlot = (slot: string): slot is MealSlotId => (MEAL_SLOT_IDS as readonly string[]).includes(slot);

export function planTurnFields(slot: SlotId, date: string, initialPlan: boolean,
  contract: PlanTurnContract = PLAN_TURN_CONTRACT, at: Date = new Date()): PlanTurnFields {
  if (contract === "scope") return { scope: { kind: "component", slotId: slot, date }, now: at.toISOString() };
  const meal = isMealSlot(slot) ? slot : undefined;
  return {
    surface: "plan", now: new Date(`${date}T12:00:00`).toISOString(),
    ...(meal ? { [initialPlan ? "planningSlot" : "planSlot"]: meal } : {}),
  };
}
