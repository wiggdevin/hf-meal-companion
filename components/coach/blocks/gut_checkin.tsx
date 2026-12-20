"use client";
import { useRef, useState } from "react";
import type { CoachBlockContext } from "@/components/coach/blocks/context";
import { GUT_STATES, type GutCheckinBlockV1, type GutState } from "@/lib/coach/blocks/gut-checkin";
import { dateInZone } from "@/lib/zoned-time";
const LABEL: Record<GutState, string> = { good: "Good", iffy: "Iffy", flare: "Flare" };
export default function GutCheckinBlock({ block, ctx }: { block: GutCheckinBlockV1; ctx: CoachBlockContext }) {
  const tapped = useRef(false), [spent, setSpent] = useState(false);
  if (spent || !ctx.isLatestAssistant) return null;
  const today = dateInZone(new Date(), ctx.tz) === block.date;
  const tap = (state: GutState) => {
    if (tapped.current) return;
    tapped.current = true; setSpent(true);
    ctx.applyAction({ kind: "log_gut", actionId: crypto.randomUUID(), flagged: [], date: block.date, state });
  };
  return <div className="flex flex-col items-end gap-2 pl-8" role="group" aria-label="Gut check-in">
    <p className="text-caption text-charcoal">{today ? "How is your gut today?" : `How was your gut on ${block.date}?`}</p>
    <div className="flex flex-wrap justify-end gap-2">
      {GUT_STATES.map((s) => <button key={s} type="button" className="tap pill shrink-0" style={{ minHeight: 44 }}
        onClick={() => tap(s)}>
        <span className="pill-in flex h-full min-h-[42px] items-center px-4 text-caption text-charcoal">{LABEL[s]}</span>
      </button>)}
    </div>
  </div>;
}
