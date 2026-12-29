"use client";
/** Saves a proposed week as the person's own meals, all of them or none, and takes it back. */
import { undoSlot, writeMeals } from "@/lib/coach/apply-slot";
import type { SlotUndoState } from "@/lib/coach/apply-shared";
import { Refused, stillAhead } from "@/lib/coach/plan-write";
import { assertCurrent, type AccountHandle } from "@/lib/device/account";
import { foodRulesEpoch, recipeVerdictEpoch } from "@/lib/foods/rules-epoch";
import { slotState } from "@/lib/plan/override-state";
import type { WeekProposal } from "@/lib/shopping/week/plan";
import { loadStore } from "@/lib/store";
import type { SlotId, StoredDay } from "@/lib/types";

export type PlanPorts = {
  save: (account: AccountHandle, proposal: WeekProposal) => Promise<SlotUndoState[]>;
  /** Answers with a sentence when only some meals went back. */
  undo: (account: AccountHandle, saved: SlotUndoState[]) => Promise<string | null>;
};
const MOVED = "Your meals or food rules changed, so nothing was saved. Plan your week again.";
const rulesNow = () => `${foodRulesEpoch()} ${recipeVerdictEpoch()}`;

export const PLAN_PORTS: PlanPorts = {
  save: async (account, proposal) => {
    if (!proposal.meals.every((m) => stillAhead(m.date, m.slot, {})) || !await proposal.stands()) {
      throw new Refused(MOVED);
    }
    // Without a stamp of the rules every food is asked for again, under the rules of this moment.
    // A week takes a moment to save. A meal they eat or change in that moment is theirs, and new rules may forbid foods together that are fine alone.
    const rules = rulesNow(), { days } = loadStore(), key = (m: { date: string; slot: SlotId }) => `${m.date}:${m.slot}`;
    const was = new Map(proposal.meals.map((m) => [key(m), slotState(days[m.date]?.itemOverrides?.[m.slot])]));
    const still = (m: { date: string; slot: SlotId }, day: StoredDay | undefined) => {
      if (rulesNow() !== rules || day?.eaten?.[m.slot] || slotState(day?.itemOverrides?.[m.slot]) !== was.get(key(m))) throw new Refused(MOVED);
    };
    return writeMeals(proposal.meals, { account }, still);
  },
  undo: async (account, dates) => {
    // Undo itself lets a single date through, also when they had that meal. A meal they had stays what it was.
    if (!dates.some((d) => stillAhead(d.date, d.slot, {}))) throw new Refused("These days are over, or you had these meals already, so Undo left them alone.");
    try { return (await undoSlot({ kind: "plan_meals", dates }, { account }))?.note ?? null; } catch (cause) {
      // Meals that are still the saved ones can be tried again. When there are none, the rest were changed since, and Undo is done.
      const { days } = loadStore();
      if (dates.some((d) => d.mutationId !== undefined && days[d.date]?.itemOverrides?.[d.slot]?.mutationId === d.mutationId)) throw cause;
      assertCurrent(account);
      return "Your meals are what they were. Any that you changed since stay as you made them.";
    }
  },
};
