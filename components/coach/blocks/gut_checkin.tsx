"use client";

import { useRef, useState } from "react";
import type { CoachBlockContext } from "@/components/coach/blocks/context";
import { GUT_STATES, type GutCheckinBlockV1, type GutState } from "@/lib/coach/blocks/gut-checkin";
import { dateInZone } from "@/lib/zoned-time";

const LABEL: Record<GutState, string> = { good: "Good", iffy: "Iffy", flare: "Flare" };

/**
 * F-031: a gut check-in, tapped at most once. Like a food idea (FoodIdeaCard), the first tap hands
 * a `log_gut` action to the ledger (chat-state `compose_action`) and the card leaves the screen;
 * the ledger's CoachActionCard under this message then shows it applying, applied or failed, with
 * Undo. Logging a check-in is additive, so the tap applies it with no second confirm. The ref
 * closes the window before React re-renders, so a double tap cannot queue a second action. Only the
 * latest reply shows it, so an old card scrolled back to cannot log a stale answer.
 */
export default function GutCheckinBlock({ block, ctx }: {
  block: GutCheckinBlockV1;
  ctx: CoachBlockContext;
}) {
  const tapped = useRef(false);
  const [spent, setSpent] = useState(false);
  if (spent || !ctx.isLatestAssistant) return null;
  const today = dateInZone(new Date(), ctx.tz) === block.date;
  const tap = (state: GutState) => {
    if (tapped.current) return;
    tapped.current = true;
    setSpent(true);
    ctx.applyAction({ kind: "log_gut", actionId: crypto.randomUUID(), flagged: [], date: block.date, state });
  };
  return (
    <div className="flex flex-col items-end gap-2 pl-8" role="group" aria-label="Gut check-in">
      <p className="text-caption text-charcoal">
        {today ? "How is your gut today?" : `How was your gut on ${block.date}?`}</p>
      <div className="flex flex-wrap justify-end gap-2">
        {GUT_STATES.map((state) => (
          <button key={state} type="button" className="tap pill shrink-0" style={{ minHeight: 44 }}
            onClick={() => tap(state)}>
            <span className="pill-in flex h-full min-h-[42px] items-center px-4 text-caption text-charcoal">
              {LABEL[state]}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
