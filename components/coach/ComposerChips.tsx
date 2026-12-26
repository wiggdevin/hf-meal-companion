"use client";
import { useState } from "react";
import type { NextActionChipBlockV1, UiBlock } from "@/lib/coach/ui-blocks";
export type ComposerChip = { id: string; label: string; prompt: string; emphasis?: "primary" };
const PROMPTS: Record<NextActionChipBlockV1["action"], string> = {
  log_meal: "Let's log my next meal.", confirm_rule: "Let's confirm that rule.",
  check_label: "Let's check that food's label.", pick_suggestion: "Show me suggestions.",
};
export function extractReplyChips(blocks?: readonly UiBlock[]): ComposerChip[] {
  const chips: ComposerChip[] = [];
  for (const b of blocks ?? []) {
    if (b.kind === "quick_replies") b.options.forEach((o, i) => chips.push({ id: `${b.id}-${i}`, label: o, prompt: o }));
    else if (b.kind === "next_action_chip") {
      chips.push({ id: b.id, label: b.label, prompt: PROMPTS[b.action], emphasis: "primary" });
    }
  }
  return chips;
}
/** The answers that the latest reply offers, over the box. They go once one is used. */
export default function ComposerChips({ replyMessageId, chips, disabled = false, onSend }: {
  replyMessageId: string | null; chips: readonly ComposerChip[]; disabled?: boolean; onSend: (text: string) => boolean | void;
}) {
  const [consumedId, setConsumedId] = useState<string | null>(null);
  if (!chips.length || (replyMessageId !== null && consumedId === replyMessageId)) return null;
  return <div className="coach-composer-chips" role="group" aria-label="Suggested replies">
    {chips.map((c) => <button key={c.id} type="button" disabled={disabled} data-emphasis={c.emphasis} className="coach-composer-chip min-h-11"
      onClick={() => { if (onSend(c.prompt) !== false && replyMessageId !== null) setConsumedId(replyMessageId); }}>{c.label}</button>)}
  </div>;
}
