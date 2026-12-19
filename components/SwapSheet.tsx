"use client";

import type { Meal, SlotId } from "@/lib/types";
import { SLOT_LABELS } from "@/lib/meals";
import Sheet from "@/components/Sheet";
import { MacroLine } from "@/components/nutrition/MacroText";

const ROW = "tap flex w-full flex-col gap-0.5 rounded-2xl border bg-surface px-3.5 py-3 text-left";
const ROW_PICKED = "border-primary outline-2 -outline-offset-2 outline-primary";

export default function SwapSheet({ slot, options, currentMealId, isDefaultPick, onSelect, onUseRotation, onClose }: {
  slot: SlotId; options: Meal[]; currentMealId: string; isDefaultPick: boolean;
  onSelect: (mealId: string) => void; onUseRotation: () => void; onClose: () => void;
}) {
  const todaysPick = isDefaultPick ? options.find((o) => o.id === currentMealId) : undefined;
  return <Sheet title={`Swap ${SLOT_LABELS[slot]}`} inset={{ label: "Swap" }}
    subtitle="Same targets either way — pick whatever’s in the kitchen." onClose={onClose}>
    <div className="flex flex-col gap-2">
      <button type="button" onClick={onUseRotation} aria-pressed={isDefaultPick} className={`${ROW} ${isDefaultPick ? ROW_PICKED : "border-hairline"}`}>
        <span className="text-caption text-charcoal">{todaysPick ? <>Today&apos;s pick: {todaysPick.name}</> : <>Today&apos;s pick</>}</span>
        {todaysPick && <span className="text-tiny tabular-nums text-muted"><MacroLine values={todaysPick.macros} /></span>}
      </button>
      {options.filter((o) => o !== todaysPick).map((o) => {
        const active = !isDefaultPick && o.id === currentMealId;
        return <button key={o.id} type="button" onClick={() => onSelect(o.id)} aria-pressed={active} className={`${ROW} ${active ? ROW_PICKED : "border-hairline"}`}>
          <span className="text-caption text-charcoal">{o.name}</span>
          <span className="text-tiny tabular-nums text-muted"><MacroLine values={o.macros} /></span>
        </button>;
      })}
    </div>
  </Sheet>;
}
