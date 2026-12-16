"use client";

import type { Expression } from "@/components/dash/companions";

export type CoachStateTitleOptions = {
  expression: Expression;
  thinking: boolean;
  hasSource?: boolean;
  doneLabel?: string | null;
  idleTitle?: string;
};

/** Maps Dash turn state to the Round 3 header state title (Blueprint §4.1). */
export function resolveCoachStateTitle({
  expression,
  thinking,
  hasSource = false,
  doneLabel,
  idleTitle = "Dash",
}: CoachStateTitleOptions): string {
  if (thinking || expression === "think") return "Thinking…";
  if (hasSource || expression === "look") return "Looking at this";
  if (doneLabel) return doneLabel;
  if (expression === "done") return "Done";
  return idleTitle;
}

export default function CoachStateTitle({
  as: Tag = "h1",
  className,
  expression,
  thinking,
  hasSource = false,
  doneLabel,
  idleTitle = "Dash",
}: CoachStateTitleOptions & {
  as?: "h1" | "h2" | "span";
  className?: string;
}) {
  const text = resolveCoachStateTitle({ expression, thinking, hasSource, doneLabel, idleTitle });
  const stateKey = thinking || expression === "think"
    ? "thinking"
    : hasSource || expression === "look"
      ? "looking"
      : doneLabel || expression === "done"
        ? "done"
        : "idle";
  return (
    <Tag className={className} data-coach-state-title={stateKey}>
      {text}
    </Tag>
  );
}
