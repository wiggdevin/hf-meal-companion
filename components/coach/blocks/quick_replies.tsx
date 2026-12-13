"use client";

import { useState } from "react";
import type { CoachBlockContext } from "@/components/coach/blocks/context";
import type { QuickRepliesBlockV1 } from "@/lib/coach/ui-blocks";

export default function QuickRepliesBlock({ block, ctx }: {
  block: QuickRepliesBlockV1;
  ctx: CoachBlockContext;
}) {
  const [hidden, setHidden] = useState(false);
  if (hidden || !ctx.isLatestAssistant) return null;
  return (
    <div className="gen-replies justify-end" aria-label="Suggested replies">
      {block.options.map((option) => (
        <button key={option} type="button" style={{ minHeight: 44 }}
          onClick={() => { if (ctx.sendText(option) !== false) setHidden(true); }}>
          {option}
        </button>
      ))}
    </div>
  );
}
