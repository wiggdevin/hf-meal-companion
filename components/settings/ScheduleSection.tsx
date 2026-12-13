"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import Button from "@/components/ui/Button";
import { DisclosurePanel } from "@/components/ui/Disclosure";
import Notice from "@/components/ui/Notice";
import { useButtonStatus } from "@/components/ui/useButtonStatus";
import { currentAccountOrNull, isCurrent, onAccountGone } from "@/lib/device/account";
import { ICS_FILENAME, generateMealPlanIcs, icsBlob, icsDataUri } from "@/lib/ics";
import { loadAcceptedRecipeSelections } from "@/lib/recipes/accepted-client";
import { todayIso } from "@/lib/settings/date";
import {
  MAX_MEALS_PER_DAY,
  MIN_MEALS_PER_DAY,
  clampMealsPerDay,
  describeMealCountChange,
  formatImpactItem,
  formatMealList,
  previewDateRange,
} from "@/lib/settings/meal-count-change";
import type { AcceptedRecipeSelection } from "@/lib/shopping/preview-contract";
import { defaultStore } from "@/lib/store";
import { SYNCED_EVENT } from "@/lib/sync/client";
import type { Settings, SlotId, Store } from "@/lib/types";
import SettingsSection from "./Section";
import { CAPTION, CARD_TITLE, FIELD_LABEL, ROW_TITLE } from "./settings-styles";
import { APP_CALENDAR_NAME } from "@/lib/brand";
import { mealCountFor, slotListFor } from "@/lib/plan";

const SHIFT_STEP = 15;
/** The share sheet's title, matching the calendar's own `X-WR-CALNAME` (`lib/ics.ts`). */
const ICS_CALENDAR_NAME = APP_CALENDAR_NAME;
type Layout = Pick<Settings, "mealsPerDay" | "activeTargetProfile">;

function shiftLabel(minutes: number): string {
  if (minutes === 0) return "On schedule";
  return `${Math.abs(minutes)} minutes ${minutes < 0 ? "earlier" : "later"}`;
}

/**
 * The meal-times card: the whole-day shift, each meal's own time, and the calendar export as its
 * last row (U17, 2026-10-04: "Calendar reminders" was a card of its own; the owner asked for fewer,
 * fuller cards, none longer than Body profile & units).
 */
function ShiftControls({ shiftMinutes, slotTimes, layout, onShiftChange, onSlotTimeChange }: {
  shiftMinutes: number;
  slotTimes: Partial<Record<SlotId, string>>;
  layout: Layout;
  onShiftChange: (minutes: number) => void;
  onSlotTimeChange: (slot: SlotId, time: string | null) => void;
}) {
  return (
    <section className="shell" aria-label="Meal times">
      <div className="surface flex flex-col gap-4 p-4">
        <div className="flex flex-col gap-1">
          <h3 id="whole-day-shift-label" className={`m-0 ${CARD_TITLE}`}>
            Shift the whole day
          </h3>
          <p className={`m-0 ${CAPTION}`}>Move every slot at once when your schedule changes.</p>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className={ROW_TITLE}>{shiftLabel(shiftMinutes)}</span>
          <div role="group" aria-labelledby="whole-day-shift-label"
            className="well inline-flex shrink-0 p-1">
            <div className="flex items-center">
              <button type="button" aria-label="Shift the day earlier"
                onClick={() => onShiftChange(shiftMinutes - SHIFT_STEP)}
                className="tap flex min-h-11 min-w-11 items-center justify-center text-heading-sm">−</button>
              <button type="button" aria-label="Shift the day later"
                onClick={() => onShiftChange(shiftMinutes + SHIFT_STEP)}
                className="tap flex min-h-11 min-w-11 items-center justify-center text-heading-sm">+</button>
            </div>
          </div>
        </div>
        {shiftMinutes !== 0 && (
          <Button variant="ghost" size="sm" onClick={() => onShiftChange(0)} className="-ml-3 self-start">
            Reset to on schedule
          </Button>
        )}
        <div className="flex flex-col gap-1 pt-2">
          <h3 className={`m-0 ${ROW_TITLE}`}>One slot&rsquo;s own time</h3>
          <p className={`m-0 ${CAPTION}`}>Applied after your whole-day shift.</p>
        </div>
        <ul className="m-0 flex list-none flex-col p-0">
          {slotListFor("rest", layout).map((id, index, slots) => {
            const label = `Meal ${index + 1}`;
            return (
              <li key={id} className={`flex items-center justify-between gap-3 py-2 ${
                index === slots.length - 1 ? "" : "border-b border-hairline"}`}>
                <label htmlFor={`slot-time-${id}`} className={`min-w-0 flex-1 ${ROW_TITLE}`}>
                  {label}
                </label>
                <div className="flex shrink-0 items-center gap-2">
                  <input id={`slot-time-${id}`} type="time" aria-label={`${label} time`}
                    value={slotTimes[id] ?? ""}
                    onChange={(event) => onSlotTimeChange(id, event.target.value || null)}
                    className="well tap min-h-11 px-3 text-caption text-charcoal" />
                  {slotTimes[id] && (
                    <Button variant="ghost" size="sm" aria-label={`Clear ${label} override`}
                      onClick={() => onSlotTimeChange(id, null)}>Clear</Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
        <CalendarRow shiftMinutes={shiftMinutes} slotTimes={slotTimes} layout={layout} />
      </div>
    </section>
  );
}

function isShareCancel(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { name?: unknown }).name === "AbortError";
}

/** Calendar reminders, the meal-times card's last row: share or download the meal times as a calendar. */
function CalendarRow({ shiftMinutes, slotTimes, layout }: {
  shiftMinutes: number; slotTimes: Partial<Record<SlotId, string>>;
  layout: Layout;
}) {
  const [status, setStatus] = useState<"idle" | "shared" | "downloaded">("idle");
  const button = useButtonStatus();
  async function addToCalendar(): Promise<void> {
    const calendar = generateMealPlanIcs({ shiftMinutes, slotTimes, ...layout });
    try {
      if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
        const file = new File([icsBlob(calendar)], ICS_FILENAME, { type: "text/calendar" });
        if (typeof navigator.canShare !== "function" || navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file], title: ICS_CALENDAR_NAME });
          setStatus("shared");
          return;
        }
      }
    } catch (error) {
      // Backing out of the share sheet is a choice, not a failure: nothing downloads (UI audit
      // 2026-10-18 §3). Any other share error continues to the direct calendar download.
      if (isShareCancel(error)) throw error;
    }
    window.location.href = icsDataUri(calendar);
    setStatus("downloaded");
  }
  return (
    <div className="flex flex-col gap-1 border-t border-hairline pt-4">
      {/* One line where it fits, the button wrapping under the title where it does not (320 px). */}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h3 className={`m-0 ${ROW_TITLE}`}>Calendar reminders</h3>
        <Button variant="secondary" size="sm" status={button.status}
          confirmLabel={status === "shared" ? "Shared" : "Downloaded"}
          onClick={() => void button.run(addToCalendar).then((result) => {
            // A dismissed share sheet leaves the button as it was, with no "Downloaded".
            if (!result.ok && isShareCancel(result.error)) button.reset();
          })}>
          Add to Calendar
        </Button>
      </div>
      <p className={`m-0 ${CAPTION}`}>
        {status === "idle"
          ? "Add your meal times to your calendar so reminders work when the app is closed."
          : `${status === "shared" ? "Shared" : "Downloaded"}. Open it and tap Add All.`}
      </p>
    </div>
  );
}

type LoadedSelections = {
  key: string;
  accountKey: string;
  tick: number;
  status: "ready" | "error";
  rows: AcceptedRecipeSelection[];
};

export default function ScheduleSection({
  shiftMinutes,
  slotTimes,
  mealsPerDay,
  activeTargetProfile,
  store,
  onMealsPerDayChange,
  onShiftChange,
  onSlotTimeChange,
}: {
  shiftMinutes: number;
  slotTimes: Partial<Record<SlotId, string>>;
  mealsPerDay?: number | null;
  activeTargetProfile?: Settings["activeTargetProfile"];
  store?: Store;
  onMealsPerDayChange?: (count: number) => void;
  onShiftChange: (minutes: number) => void;
  onSlotTimeChange: (slot: SlotId, time: string | null) => void;
}) {
  const today = todayIso();
  const layout = { mealsPerDay, activeTargetProfile };
  const effectiveStore = useMemo<Store>(() => {
    const base = store ?? defaultStore();
    return {
      ...base,
      settings: {
        ...base.settings,
        shiftMinutes,
        slotTimes,
        mealsPerDay: mealsPerDay !== undefined ? mealsPerDay : base.settings.mealsPerDay,
        activeTargetProfile: activeTargetProfile !== undefined
          ? activeTargetProfile
          : base.settings.activeTargetProfile ?? null,
      },
    };
  }, [store, shiftMinutes, slotTimes, mealsPerDay, activeTargetProfile]);

  const savedCount = mealCountFor(effectiveStore.settings, today);
  const [draftCount, setDraftCount] = useState<number | null>(null);
  const [prevSaved, setPrevSaved] = useState(savedCount);
  const [confirmedCount, setConfirmedCount] = useState<number | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [accountTick, setAccountTick] = useState(0);
  const [loaded, setLoaded] = useState<LoadedSelections | null>(null);

  if (prevSaved !== savedCount) {
    setPrevSaved(savedCount);
    setDraftCount(null);
    if (confirmedCount !== null && confirmedCount !== savedCount) {
      setConfirmedCount(null);
    }
  }

  const activeDraft = draftCount !== null && draftCount !== savedCount ? draftCount : null;
  const shownCount = activeDraft ?? savedCount;
  const isDirty = activeDraft !== null;
  const needsServerCheck = isDirty && shownCount < savedCount;

  const range = useMemo(() => previewDateRange(today), [today]);
  const rangeKey = `${range.start}..${range.end}`;
  const panelId = `${useId().replace(/:/g, "")}-meal-count-preview`;
  const lessRef = useRef<HTMLButtonElement | null>(null);
  const moreRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => onAccountGone(() => {
    setDraftCount(null);
    setConfirmedCount(null);
    setLoaded(null);
    setAccountTick((count) => count + 1);
  }), []);

  useEffect(() => {
    if (!needsServerCheck) return;
    const refresh = () => setReloadTick((count) => count + 1);
    window.addEventListener("recipe-plan-accepted", refresh);
    window.addEventListener(SYNCED_EVENT, refresh);
    return () => {
      window.removeEventListener("recipe-plan-accepted", refresh);
      window.removeEventListener(SYNCED_EVENT, refresh);
    };
  }, [needsServerCheck]);

  useEffect(() => {
    if (!needsServerCheck) return;
    const h = currentAccountOrNull();
    if (!h) return;
    const acctKey = `${h.userId}:${h.epoch}`;
    let live = true;
    void loadAcceptedRecipeSelections(range.start, range.end).then(
      (rows) => {
        if (!live || !isCurrent(h)) return;
        setLoaded({ key: rangeKey, accountKey: acctKey, tick: reloadTick, status: "ready", rows });
      },
      () => {
        if (!live || !isCurrent(h)) return;
        setLoaded({ key: rangeKey, accountKey: acctKey, tick: reloadTick, status: "error", rows: [] });
      },
    );
    return () => { live = false; };
  }, [needsServerCheck, range.start, range.end, rangeKey, reloadTick, accountTick]);

  const currentAccount = currentAccountOrNull();
  const acctKey = currentAccount ? `${currentAccount.userId}:${currentAccount.epoch}` : null;
  const matchedLoad = loaded && acctKey
    && loaded.key === rangeKey
    && loaded.accountKey === acctKey
    && loaded.tick === reloadTick
    ? loaded
    : null;
  const readStatus: "loading" | "ready" | "error" = !needsServerCheck
    ? "ready"
    : !acctKey
      ? "error"
      : matchedLoad
        ? matchedLoad.status
        : "loading";

  const summary = useMemo(() => {
    if (!isDirty) return null;
    const rows = readStatus === "ready" && matchedLoad ? matchedLoad.rows : [];
    return describeMealCountChange(effectiveStore, shownCount, today, rows);
  }, [isDirty, readStatus, matchedLoad, effectiveStore, shownCount, today]);

  function stepDraft(delta: number): void {
    const next = clampMealsPerDay(shownCount + delta);
    setConfirmedCount(null);
    setDraftCount(next === savedCount ? null : next);
  }

  function focusStepper(targetCount: number): void {
    const preferred = targetCount < MAX_MEALS_PER_DAY ? moreRef.current : lessRef.current;
    preferred?.focus({ preventScroll: true });
  }

  function keepSaved(): void {
    // Render first: at a draft of 6 or 2 the button to focus is still disabled, and a disabled
    // button takes no focus.
    flushSync(() => {
      setDraftCount(null);
      setConfirmedCount(null);
    });
    focusStepper(savedCount);
  }

  function confirmDraft(): void {
    if (activeDraft === null) return;
    const target = activeDraft;
    setDraftCount(null);
    setConfirmedCount(target);
    onMealsPerDayChange?.(target);
    focusStepper(target);
  }

  return (
    <SettingsSection anchor="schedule" title="Schedule & reminders">
      <section className="shell" aria-label="Meals per day">
        <div className="surface flex flex-col p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <h3 className={`m-0 ${ROW_TITLE}`}>Meals per day</h3>
              <p className={`m-0 ${CAPTION}`}>Choose what fits your day.</p>
            </div>
            <div role="group" aria-label="Meals per day" className="well inline-flex shrink-0 items-center p-1">
              <button ref={lessRef} type="button" aria-label="Fewer meals" disabled={shownCount <= MIN_MEALS_PER_DAY}
                onClick={() => stepDraft(-1)}
                className="tap flex min-h-11 min-w-11 items-center justify-center text-heading-sm disabled:opacity-40">−</button>
              <output aria-live="polite" className="min-w-6 text-center tabular-nums">
                {shownCount}
                {isDirty ? (
                  <span className="sr-only"> meals per day, not saved yet</span>
                ) : confirmedCount !== null ? (
                  <span className="sr-only">
                    {confirmedCount === savedCount
                      ? " meals per day, saved"
                      : ` — changed to ${confirmedCount} meals per day`}
                  </span>
                ) : null}
              </output>
              <button ref={moreRef} type="button" aria-label="More meals" disabled={shownCount >= MAX_MEALS_PER_DAY}
                onClick={() => stepDraft(1)}
                className="tap flex min-h-11 min-w-11 items-center justify-center text-heading-sm disabled:opacity-40">+</button>
            </div>
          </div>

          <DisclosurePanel id={panelId} open={isDirty} keepMounted={false}
            className="mt-4 flex flex-col gap-3 border-t border-hairline pt-4">
            {summary && (
              <>
                <div className="flex flex-col gap-1.5 text-caption text-graphite">
                  <p className="m-0 font-medium text-charcoal">
                    Applies right away, starting today and for coming days.
                  </p>
                  {summary.direction === "increase" ? (
                    <p className="m-0">
                      Adds {formatMealList(summary.addedMeals)}.
                      {summary.keptTimesShift && summary.nextFirstClock
                        ? ` Other meal times adjust to fit ${summary.nextCount} meals (starting at ${summary.nextFirstClock}).`
                        : ""}
                    </p>
                  ) : (
                    <p className="m-0">
                      Removes {formatMealList(summary.removedMeals)} from your daily schedule.
                      {summary.keptTimesShift && summary.nextFirstClock
                        ? ` Remaining meal times adjust to fit ${summary.nextCount} meals (starting at ${summary.nextFirstClock}).`
                        : ""}
                    </p>
                  )}
                  <p className="m-0 text-muted">
                    {summary.direction === "increase"
                      ? "Meals already eaten or logged (today included) and dishes you placed stay."
                      : "Meals already eaten or logged (today included), dishes you placed, and edited meals stay on their days."}
                    {summary.hasHiddenOnlyItems
                      ? " Custom times or notes on empty removed slots are hidden, not deleted."
                      : ""}
                  </p>
                </div>

                {summary.direction === "decrease" && (
                  <>
                    {readStatus === "loading" && (
                      <Notice tone="info" title="Checking placed dishes…">
                        Placed dishes for the next 7 days could not be checked yet. You can still confirm now.
                      </Notice>
                    )}
                    {readStatus === "error" && (
                      <Notice
                        tone="attention"
                        title="Placed dishes could not be checked."
                        action={acctKey ? { label: "Try again", onClick: () => setReloadTick((n) => n + 1) } : undefined}
                      >
                        You can still confirm offline. Any dish you placed stays on its day.
                      </Notice>
                    )}
                    {summary.affectedItems.length > 0 ? (
                      <div className="flex flex-col gap-1">
                        <p className={`m-0 ${FIELD_LABEL}`}>In those slots over the next 7 days</p>
                        <ul className="m-0 flex list-disc flex-col gap-1 pl-5 text-caption text-graphite">
                          {summary.affectedItems.map((item) => (
                            <li key={`${item.date}:${item.slot}`} className="break-words">
                              {formatImpactItem(item)}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : readStatus === "ready" ? (
                      <p className={`m-0 ${CAPTION}`}>
                        No placed dishes or edits in those slots over the next 7 days.
                      </p>
                    ) : null}
                  </>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <Button variant="primary" size="md" onClick={confirmDraft}>
                    Change to {shownCount} meals
                  </Button>
                  <Button variant="tertiary" size="md" onClick={keepSaved}>
                    Keep {savedCount} meals
                  </Button>
                </div>
              </>
            )}
          </DisclosurePanel>
        </div>
      </section>
      <ShiftControls shiftMinutes={shiftMinutes} slotTimes={slotTimes} layout={layout}
        onShiftChange={onShiftChange} onSlotTimeChange={onSlotTimeChange} />
    </SettingsSection>
  );
}
