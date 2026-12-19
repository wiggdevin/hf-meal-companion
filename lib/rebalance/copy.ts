// Draft neutral copy for the read-only Rebalance panel (never compares against target).
import type { PanelCopyKey, RebalancePanelCard, RebalancePanelNumbers } from "./panel";

type PanelCopy = { headline: string; sub: readonly string[] };
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

function incompleteIntakeLines(numbers: RebalancePanelNumbers): string[] {
  const lines: string[] = [];
  if (numbers.recordedKcal > 0) lines.push(`At least ${numbers.recordedKcal} kcal accounted for`);
  const { estimatedSlots, unknownSlots, unknownItems, unknownEntries, partial } = numbers.intake;
  if (estimatedSlots > 0) lines.push(`${estimatedSlots} ${plural(estimatedSlots, "eaten meal is", "eaten meals are")} an estimate`);
  if (unknownSlots > 0) lines.push(`${unknownSlots} ${plural(unknownSlots, "eaten meal has", "eaten meals have")} no calorie record`);
  const unknownLogged = unknownItems + unknownEntries;
  if (unknownLogged > 0) lines.push(`${unknownLogged} ${plural(unknownLogged, "logged food has", "logged foods have")} no calorie value`);
  if (partial) lines.push("A recipe is only partly measured");
  return lines;
}

export function copyFor(copyKey: PanelCopyKey, numbers: RebalancePanelNumbers, cards: readonly RebalancePanelCard[]): PanelCopy {
  switch (copyKey) {
    case "no_target": return { headline: "Set up your targets", sub: [] };
    case "incomplete_intake": return { headline: "Intake is not fully known", sub: incompleteIntakeLines(numbers) };
    case "on_track": return { headline: "On track", sub: [`${numbers.leftKcal ?? 0} kcal left`] };
    case "under": {
      const missed = cards.find((c) => c.status === "missed");
      return { headline: `${numbers.leftKcal ?? 0} kcal left today`, sub: missed ? [`${missed.label} went by`] : [] };
    }
    case "over": return { headline: `Your plan comes to ${(numbers.plannedKcal ?? 0) - (numbers.targetKcal ?? 0)} kcal over`, sub: ["You can open a meal below to clear or change it"] };
    case "spent": return { headline: `${numbers.recordedKcal - (numbers.targetKcal ?? 0)} kcal past today's target`, sub: ["Tomorrow starts fresh"] };
    case "no_action": return { headline: "Nothing left to change today", sub: ["Tomorrow starts fresh"] };
  }
}
