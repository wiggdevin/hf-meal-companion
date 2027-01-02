"use client";

import { useCallback, useId, useRef, useState } from "react";
import { AnimatePresence } from "motion/react";
import DayTypeChip from "@/components/DayTypeChip";
import DayTypeMenu from "@/components/DayTypeMenu";
import { dayTypeChoicePatch, savePlanDay, toggleFloorDay } from "@/lib/plan-day-client";
import { createChoiceGate, nextChoiceAction, type ChoiceGate, type DayTypeChoice } from "@/lib/plan-day";
import type { DayType } from "@/lib/types";

export default function DayTypeToggle({ date, dayType, override, onSaved, quickMeals, onDayChange, advice }: {
  onDayChange?: (choice: DayTypeChoice) => Promise<void>; advice?: string;
  date: string; quickMeals?: boolean; dayType: DayType; override: DayType | undefined; onSaved: () => void;
}) {
  const [ui, setUi] = useState({ open: false, error: null as string | null, saving: false });
  const gateRef = useRef<ChoiceGate | null>(null);
  gateRef.current ??= createChoiceGate();
  const gate = gateRef.current, locked = override !== undefined, wrapper = useRef<HTMLDivElement>(null), menuId = useId();
  const close = useCallback(() => setUi((u) => ({ ...u, open: false })), []);

  async function runSave(work: () => Promise<unknown>, closeOnSuccess: boolean) {
    gate.claim(); setUi((u) => ({ ...u, saving: true, error: null }));
    try { await work(); }
    catch { setUi((u) => ({ ...u, error: "Couldn't save. Try again." })); return; }
    finally { gate.release(); setUi((u) => ({ ...u, saving: false })); }
    if (closeOnSuccess) setUi((u) => ({ ...u, open: false }));
    onSaved();
  }

  return (
    <div ref={wrapper} className="relative min-w-0">
      <DayTypeChip dayType={dayType} override={override} open={ui.open} menuId={menuId} onOpen={() => setUi((u) => ({ ...u, error: null, open: !u.open }))} />
      <AnimatePresence>
        {ui.open && (
          <DayTypeMenu key={`day-type-${date}`} id={menuId} anchor={wrapper} date={date} dayType={dayType} locked={locked} saving={ui.saving} error={ui.error} quickMeals={quickMeals} advice={advice}
            onQuickMeals={quickMeals === undefined ? undefined : () => { if (!gate.saving()) void runSave(() => toggleFloorDay(date), false); }}
            onChoose={(c: DayTypeChoice) => {
              const action = nextChoiceAction({ saving: gate.saving(), dayType, locked }, c);
              if (action === "close") close(); else if (action !== "ignore") void runSave(() => onDayChange ? onDayChange(c) : savePlanDay(date, dayTypeChoicePatch(c)), true);
            }} onClose={close} />
        )}
      </AnimatePresence>
    </div>
  );
}
