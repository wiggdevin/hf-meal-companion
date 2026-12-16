"use client";

import { useState } from "react";
import { openProgramBuilder } from "@/lib/coach/program-intent";
import type { NextActionChipBlockV1, UiBlock } from "@/lib/coach/ui-blocks";

export type ComposerChip = {
  id: string;
  label: string;
  prompt?: string;
  kind: "program" | "send";
  emphasis?: "primary" | "default";
};

export const STARTER_CHIPS: readonly ComposerChip[] = [
  { id: "starter-program", label: "Build a program", kind: "program", emphasis: "primary" },
  { id: "starter-dinner", label: "Plan dinner", prompt: "Help me plan dinner tonight.", kind: "send" },
  { id: "starter-shop", label: "Shop my list", prompt: "Review my grocery list.", kind: "send" },
  { id: "starter-protein", label: "Check protein", prompt: "How much protein have I logged today?", kind: "send" },
];

const NEXT_ACTION_PROMPTS: Record<NextActionChipBlockV1["action"], string> = {
  log_meal: "Let's log my next meal.",
  confirm_rule: "Let's confirm that rule.",
  check_label: "Let's check that food's label.",
  pick_suggestion: "Show me suggestions.",
};

/** Extracts latest reply's quick_replies and next_action_chip blocks for docking above the composer. */
export function extractReplyChips(blocks?: readonly UiBlock[]): ComposerChip[] {
  if (!blocks?.length) return [];
  const chips: ComposerChip[] = [];
  for (const block of blocks) {
    if (block.kind === "quick_replies") {
      block.options.forEach((option, index) => {
        chips.push({
          id: `${block.id}-${index}`,
          label: option,
          prompt: option,
          kind: "send",
        });
      });
    } else if (block.kind === "next_action_chip") {
      chips.push({
        id: block.id,
        label: block.label,
        prompt: NEXT_ACTION_PROMPTS[block.action],
        kind: "send",
        emphasis: "primary",
      });
    }
  }
  return chips;
}

export default function ComposerChips({
  isEmpty,
  replyMessageId = null,
  replyChips = [],
  disabled = false,
  onSend,
  onBuildProgram,
}: {
  isEmpty: boolean;
  replyMessageId?: string | null;
  replyChips?: readonly ComposerChip[];
  disabled?: boolean;
  onSend: (text: string) => boolean | void;
  onBuildProgram?: () => void;
}) {
  const [consumedMessageId, setConsumedMessageId] = useState<string | null>(null);
  const replyConsumed = !isEmpty && replyMessageId !== null && consumedMessageId === replyMessageId;
  const chips = isEmpty ? STARTER_CHIPS : replyConsumed ? [] : replyChips;

  if (!chips.length) return null;

  return (
    <div
      className="coach-composer-chips"
      role="group"
      aria-label="Suggested replies"
      data-composer-chips={isEmpty ? "starter" : "reply"}
    >
      {chips.map((chip) => (
        <button
          key={chip.id}
          type="button"
          disabled={chip.kind === "send" && disabled}
          data-emphasis={chip.emphasis === "primary" ? "primary" : undefined}
          className="coach-composer-chip min-h-11"
          onClick={() => {
            if (chip.kind === "program") {
              if (onBuildProgram) onBuildProgram();
              else openProgramBuilder();
              return;
            }
            if (!chip.prompt) return;
            const accepted = onSend(chip.prompt);
            if (!isEmpty && replyMessageId !== null && accepted !== false) {
              setConsumedMessageId(replyMessageId);
            }
          }}
        >
          {chip.label}
        </button>
      ))}
    </div>
  );
}
