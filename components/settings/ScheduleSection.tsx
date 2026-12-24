"use client";
import { useRef, useState } from "react";
import Button from "@/components/ui/Button";
import { useButtonStatus } from "@/components/ui/useButtonStatus";
import { ICS_FILENAME, generateMealPlanIcs, icsBlob, icsDataUri } from "@/lib/ics";
import type { Settings, SlotId, Store } from "@/lib/types";
import MealCountCard from "./MealCountCard";
import MealReminders from "./MealReminders";
import SettingsSection from "./Section";
import { CAPTION, CARD_TITLE, ROW_TITLE } from "./settings-styles";
import { APP_CALENDAR_NAME } from "@/lib/brand";
import { slotListFor } from "@/lib/plan";

const SHIFT_STEP = 15;
const ICS_CALENDAR_NAME = APP_CALENDAR_NAME;
const isCancel = (e: unknown) => typeof e === "object" && e !== null && (e as { name?: unknown }).name === "AbortError";
async function shareOrDownloadCalendar(ics: string): Promise<"shared" | "downloaded"> {
  try {
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      const file = new File([icsBlob(ics)], ICS_FILENAME, { type: "text/calendar" });
      if (typeof navigator.canShare !== "function" || navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: ICS_CALENDAR_NAME }); return "shared";
      }
    }
  } catch (e) { if (isCancel(e)) throw e; }
  window.location.href = icsDataUri(ics); return "downloaded";
}

export default function ScheduleSection({ shiftMinutes, slotTimes, timeZone, mealsPerDay, activeTargetProfile, store,
  onMealsPerDayChange, onShiftChange, onSlotTimeChange }: {
  shiftMinutes: number; slotTimes: Partial<Record<SlotId, string>>; timeZone?: string | null;
  mealsPerDay?: number | null; activeTargetProfile?: Settings["activeTargetProfile"]; store?: Store;
  onMealsPerDayChange?: (count: number) => void; onShiftChange: (minutes: number) => void;
  onSlotTimeChange: (slot: SlotId, time: string | null) => void;
}) {
  const layout = { mealsPerDay, activeTargetProfile }, [cal, setCal] = useState<"idle" | "shared" | "downloaded">("idle"), btn = useButtonStatus();
  const shiftLabel = shiftMinutes === 0 ? "On schedule" : `${Math.abs(shiftMinutes)} minutes ${shiftMinutes < 0 ? "earlier" : "later"}`;
  // Reset and Clear leave the screen when they are pressed. Focus goes to the row they belong to, not to the time box: a phone would open its picker.
  const later = useRef<HTMLButtonElement>(null);
  const zone = timeZone === undefined ? "Not loaded yet" : timeZone?.trim() || "No time zone saved yet";
  const addCal = async () => setCal(await shareOrDownloadCalendar(generateMealPlanIcs({ shiftMinutes, slotTimes, ...layout })));
  return <SettingsSection anchor="schedule" title="Schedule & reminders">
    <MealCountCard shiftMinutes={shiftMinutes} slotTimes={slotTimes} mealsPerDay={mealsPerDay}
      activeTargetProfile={activeTargetProfile} store={store} onMealsPerDayChange={onMealsPerDayChange} />
    <section className="shell" aria-label="Meal times"><div className="surface flex flex-col gap-4 p-4">
      <div className="flex flex-col gap-1">
        <h3 id="whole-day-shift-label" className={`m-0 ${CARD_TITLE}`}>Shift the whole day</h3>
        <p className={`m-0 ${CAPTION}`}>Move every slot at once when your schedule changes.</p>
      </div>
      <div className="flex items-center justify-between gap-4">
        <output aria-live="polite" className={ROW_TITLE}>{shiftLabel}</output>
        <div role="group" aria-labelledby="whole-day-shift-label" className="well inline-flex shrink-0 p-1">
          <div className="flex items-center">
            <button type="button" aria-label="Shift the day earlier" onClick={() => onShiftChange(shiftMinutes - SHIFT_STEP)}
              className="tap flex min-h-11 min-w-11 items-center justify-center text-heading-sm">−</button>
            <button ref={later} type="button" aria-label="Shift the day later" onClick={() => onShiftChange(shiftMinutes + SHIFT_STEP)}
              className="tap flex min-h-11 min-w-11 items-center justify-center text-heading-sm">+</button>
          </div>
        </div>
      </div>
      {shiftMinutes !== 0 && <Button variant="ghost" size="sm" onClick={() => { onShiftChange(0); later.current?.focus({ preventScroll: true }); }} className="-ml-3 self-start">Reset to on schedule</Button>}
      <div className="flex flex-col gap-1 pt-2">
        <h3 className={`m-0 ${ROW_TITLE}`}>One slot&rsquo;s own time</h3>
        <p className={`m-0 ${CAPTION}`}>Applied after your whole-day shift.</p>
      </div>
      <ul className="m-0 flex list-none flex-col p-0">
        {slotListFor("rest", layout).map((id, i, slots) => {
          const label = `Meal ${i + 1}`;
          return <li key={id} className={`flex items-center justify-between gap-3 py-2 ${i === slots.length - 1 ? "" : "border-b border-hairline"}`}>
            <label id={`slot-label-${id}`} tabIndex={-1} htmlFor={`slot-time-${id}`} className={`min-w-0 flex-1 outline-none ${ROW_TITLE}`}>{label}</label>
            <div className="flex shrink-0 items-center gap-2">
              <input id={`slot-time-${id}`} type="time" aria-label={`${label} time`} value={slotTimes[id] ?? ""}
                onChange={(e) => onSlotTimeChange(id, e.target.value || null)} className="well tap min-h-11 px-3 text-caption text-charcoal" />
              {slotTimes[id] && <Button variant="ghost" size="sm" aria-label={`Clear ${label} override`} onClick={() => {
                onSlotTimeChange(id, null); document.getElementById(`slot-label-${id}`)?.focus({ preventScroll: true });
              }}>Clear</Button>}
            </div>
          </li>;
        })}
      </ul>
      <div className="flex flex-col gap-1 border-t border-hairline pt-4">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <h3 className={`m-0 ${ROW_TITLE}`}>Time zone</h3>
          <span className="min-w-0 break-words text-caption text-charcoal">{zone}</span>
        </div>
        <p className={`m-0 ${CAPTION}`}>Saved to your account. Reminders in your calendar follow your phone&rsquo;s own clock.</p>
      </div>
      <MealReminders plan={{ shiftMinutes, slotTimes, ...layout }} />
      <div className="flex flex-col gap-1 border-t border-hairline pt-4">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <h3 className={`m-0 ${ROW_TITLE}`}>Calendar reminders</h3>
          <Button variant="secondary" size="sm" status={btn.status} confirmLabel={cal === "shared" ? "Shared" : "Downloaded"}
            onClick={() => void btn.run(addCal).then((r) => { if (!r.ok && isCancel(r.error)) btn.reset(); })}>Add to Calendar</Button>
        </div>
        <p className={`m-0 ${CAPTION}`}>{cal === "idle" ? "Add your meal times to your calendar so reminders work when the app is closed."
          : `${cal === "shared" ? "Shared" : "Downloaded"}. Open it and tap Add All.`}</p>
      </div>
    </div></section>
  </SettingsSection>;
}
