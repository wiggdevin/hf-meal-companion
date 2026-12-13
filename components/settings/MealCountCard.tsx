"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import Button from "@/components/ui/Button";
import { DisclosurePanel } from "@/components/ui/Disclosure";
import Notice from "@/components/ui/Notice";
import { currentAccountOrNull, isCurrent, onAccountGone } from "@/lib/device/account";
import { mealCountFor } from "@/lib/plan";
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
import { CAPTION, FIELD_LABEL, ROW_TITLE } from "./settings-styles";

type LoadedSelections = {
  key: string;
  accountKey: string;
  tick: number;
  status: "ready" | "error";
  rows: AcceptedRecipeSelection[];
};

/** Meals per day: a stepper that drafts a count and shows what it changes before it is saved (JA-004). */
export default function MealCountCard({
  shiftMinutes, slotTimes, mealsPerDay, activeTargetProfile, store, onMealsPerDayChange,
}: {
  shiftMinutes: number;
  slotTimes: Partial<Record<SlotId, string>>;
  mealsPerDay?: number | null;
  activeTargetProfile?: Settings["activeTargetProfile"];
  store?: Store;
  onMealsPerDayChange?: (count: number) => void;
}) {
  const today = todayIso();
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
  );
}
