"use client";
import { useState } from "react";
import type { CoachBlockContext } from "@/components/coach/blocks/context";
import type { QuickRepliesBlockV1 } from "@/lib/coach/ui-blocks";
export default function QuickRepliesBlock({ block, ctx, ariaLabel = "Suggested replies" }: {
  block: QuickRepliesBlockV1; ctx: CoachBlockContext; ariaLabel?: string;
}) {
  const [hidden, setHidden] = useState(false);
  if (hidden || !ctx.isLatestAssistant) return null;
  return <div className="gen-replies justify-end" aria-label={ariaLabel}>
    {block.options.map((opt) => <button key={opt} type="button" style={{ minHeight: 44 }}
      onClick={() => { if (ctx.sendText(opt) !== false) setHidden(true); }}>{opt}</button>)}
  </div>;
}
