"use client";
import { useState } from "react";
import { openProgramBuilder } from "@/lib/coach/program-intent";
import type { NextActionChipBlockV1, UiBlock } from "@/lib/coach/ui-blocks";
export type ComposerChip = { id: string; label: string; prompt?: string; kind: "program" | "send"; emphasis?: "primary" | "default" };
export const STARTER_CHIPS: readonly ComposerChip[] = [
  { id: "starter-program", label: "Build a program", kind: "program", emphasis: "primary" },
  { id: "starter-dinner", label: "Plan dinner", prompt: "Help me plan dinner tonight.", kind: "send" },
  { id: "starter-shop", label: "Shop my list", prompt: "Review my grocery list.", kind: "send" },
  { id: "starter-protein", label: "Check protein", prompt: "How much protein have I logged today?", kind: "send" },
];
const PROMPTS: Record<NextActionChipBlockV1["action"], string> = {
  log_meal: "Let's log my next meal.", confirm_rule: "Let's confirm that rule.",
  check_label: "Let's check that food's label.", pick_suggestion: "Show me suggestions.",
};
export function extractReplyChips(blocks?: readonly UiBlock[]): ComposerChip[] {
  const chips: ComposerChip[] = [];
  for (const b of blocks ?? []) {
    if (b.kind === "quick_replies") b.options.forEach((o, i) => chips.push({ id: `${b.id}-${i}`, label: o, prompt: o, kind: "send" }));
    else if (b.kind === "next_action_chip") {
      chips.push({ id: b.id, label: b.label, prompt: PROMPTS[b.action], kind: "send", emphasis: "primary" });
    }
  }
  return chips;
}
export default function ComposerChips({ isEmpty, replyMessageId = null, replyChips = [], disabled = false, onSend, onBuildProgram }: {
  isEmpty: boolean; replyMessageId?: string | null; replyChips?: readonly ComposerChip[];
  disabled?: boolean; onSend: (text: string) => boolean | void; onBuildProgram?: () => void;
}) {
  const [consumedId, setConsumedId] = useState<string | null>(null);
  const chips = isEmpty ? STARTER_CHIPS : replyMessageId !== null && consumedId === replyMessageId ? [] : replyChips;
  if (!chips.length) return null;
  return <div className="coach-composer-chips" role="group" aria-label="Suggested replies"
    data-composer-chips={isEmpty ? "starter" : "reply"}>
    {chips.map((c) => <button key={c.id} type="button" disabled={c.kind === "send" && disabled}
      data-emphasis={c.emphasis === "primary" ? "primary" : undefined} className="coach-composer-chip min-h-11"
      onClick={() => {
        if (c.kind === "program") { (onBuildProgram ?? openProgramBuilder)(); return; }
        if (c.prompt && onSend(c.prompt) !== false && !isEmpty && replyMessageId !== null) setConsumedId(replyMessageId);
      }}>{c.label}</button>)}
  </div>;
}
