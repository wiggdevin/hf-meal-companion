"use client";

import { AnimatePresence } from "motion/react";
import Fold from "@/components/ui/Fold";
import RuleMark from "@/components/ui/RuleMark";
import type { FoodComponent, ResolvedSlot, RuleMark as RuleMarkValue } from "@/lib/types";

type MarkedSlot = Pick<ResolvedSlot, "components" | "componentRuleMarks" | "eaten">;

export function lineRuleMarks(slot: MarkedSlot, shown: readonly FoodComponent[]): (RuleMarkValue | null)[] {
  const marks = slot.componentRuleMarks ?? [];
  if (slot.eaten) return shown.map(() => null);
  if (shown === slot.components) return shown.map((_, i) => marks[i] ?? null);
  const byName = new Map<string, RuleMarkValue>();
  slot.components.forEach((c, i) => { if (marks[i] && !byName.has(c.name)) byName.set(c.name, marks[i]!); });
  return shown.map((c) => byName.get(c.name) ?? null);
}

export function slotRuleMark(slot: MarkedSlot & Pick<ResolvedSlot, "ruleMark">, expanded: boolean): RuleMarkValue | null {
  if (slot.eaten || !slot.ruleMark) return null;
  if (expanded && lineRuleMarks(slot, slot.components).some(Boolean)) return null;
  return slot.ruleMark;
}

export const SlotRuleMarkLine = ({ mark }: { mark: RuleMarkValue | null }) => (
  <AnimatePresence initial={false}>
    {mark && <Fold key="rule-mark"><div data-slot-rule-mark={mark.verdict} className="pt-3 pb-2"><RuleMark mark={mark} /></div></Fold>}
  </AnimatePresence>
);
