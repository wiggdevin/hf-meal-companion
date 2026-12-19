/** CaloriesCard stepper wiring: training steppers and rest stepper step by 50 kcal. */
import type { ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";
import CaloriesCard from "@/components/settings/CaloriesCard";

type Node = ReactElement<Record<string, unknown>> | Node[] | string | number | null | undefined;
function findButton(node: Node, ariaLabel: string): { onClick: () => void } | null {
  if (node == null || typeof node === "string" || typeof node === "number") return null;
  if (Array.isArray(node)) { for (const c of node) { const h = findButton(c, ariaLabel); if (h) return h; } return null; }
  if (typeof node.type === "function") return findButton((node.type as (p: Record<string, unknown>) => Node)(node.props), ariaLabel);
  if (node.type === "button" && node.props["aria-label"] === ariaLabel) return { onClick: node.props.onClick as () => void };
  return findButton(node.props.children as Node, ariaLabel);
}

describe("CaloriesCard training steppers and rest stepper", () => {
  it.each([["Increase Training day", "training", 2450], ["Decrease Training day", "training", 2350],
    ["Increase Rest day", "rest", 2050]] as const)("wires %s to its own setter at 50 kcal", (label, which, value) => {
    const onTrainingChange = vi.fn(); const onRestChange = vi.fn();
    const tree = CaloriesCard({ trainingKcal: 2400, restKcal: 2000, trainingCaption: null, restCaption: null,
      trainingAlert: null, restAlert: null, onTrainingChange, onRestChange }) as Node;
    findButton(tree, label)?.onClick();
    expect(which === "training" ? onTrainingChange : onRestChange).toHaveBeenCalledWith(value);
    expect(which === "training" ? onRestChange : onTrainingChange).not.toHaveBeenCalled();
  });
});
