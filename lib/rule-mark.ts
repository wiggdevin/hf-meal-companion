import type { ResolvedSlot, RuleMark } from "@/lib/types";
export const RULE_MARK_LABEL: Record<RuleMark["verdict"], string> = {
  blocked: "Off your rules",
  unknown: "Check",
};
export const RULES_UNCHECKED: RuleMark = { verdict: "unknown", reason: "Your food rules could not be checked just now." };
export const RULES_TO_REVIEW: RuleMark = { verdict: "unknown", reason: "Your food rules need a review first." };
export function sameRuleMark(a: RuleMark | null | undefined, b: RuleMark | null | undefined): boolean {
  if (!a || !b) return !a && !b;
  return a.verdict === b.verdict && a.reason === b.reason;
}
export function ruleMarkKey(mark: RuleMark | null | undefined): string {
  return mark ? `${mark.verdict}:${mark.reason}` : "";
}
export function ruleMarkReason(mark: RuleMark): string {
  return mark.reason.charAt(0).toUpperCase() + mark.reason.slice(1);
}
export function worseRuleMark(a: RuleMark | null | undefined, b: RuleMark | null | undefined): RuleMark | null {
  const rank = (mark: RuleMark | null | undefined) => (!mark ? 0 : mark.verdict === "blocked" ? 2 : 1);
  return rank(b) > rank(a) ? b ?? null : a ?? null;
}
export function plannedRuleMark(slot: Pick<ResolvedSlot, "eaten" | "ruleMark" | "componentRuleMarks">): RuleMark | null {
  if (slot.eaten) return null;
  return [slot.ruleMark, ...(slot.componentRuleMarks ?? [])].reduce<RuleMark | null>(worseRuleMark, null);
}
