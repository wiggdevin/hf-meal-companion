"use client";
import { useCallback, useEffect, useState } from "react";
import { useAcceptedRecipes } from "@/components/today/useAcceptedRecipes";
import { isCurrent, type AccountHandle } from "@/lib/device/account";
import { loadEligibleLocalFoodIds } from "@/lib/foods/eligible-client";
import { fetchSleep } from "@/lib/health/workouts-client";
import { LOG_QUEUED_EVENT } from "@/lib/log-commit-client";
import { fetchDynamic } from "@/lib/nutrition/dynamic-client";
import type { LiquidDynamicResult } from "@/lib/nutrition/liquid-dynamic-types";
import { useRecipeAccess } from "@/lib/recipe-access-client";
import { resolveDay } from "@/lib/resolve";
import { RULES_TO_REVIEW, RULES_UNCHECKED } from "@/lib/rule-mark";
import { todayIso } from "@/lib/settings/date";
import { loadStore } from "@/lib/store";
import { SYNCED_EVENT } from "@/lib/sync/client";
import { nextMeal, type NextMeal } from "@/lib/today/board";
import { shiftCalendarDay } from "@/lib/today/calendar";
import { todayResolveInputs } from "@/lib/today/resolve-inputs";
import { lastNight } from "@/lib/training/day-brief";
import type { ResolvedDay, RuleMark, Store } from "@/lib/types";

const RECIPES_UNREAD: RuleMark = { verdict: "unknown", reason: "Your planned recipes could not be checked just now." };
export type DayNow = { store: Store; today: string; minutes: number; pass: number };
const read = () => { const n = new Date(); return { store: loadStore(), today: todayIso(), minutes: n.getHours() * 60 + n.getMinutes() }; };

/** The phone's day, read again each minute, and in full (`pass`) after a sync, a log or a return to the screen. */
export function useDayNow(): { day: DayNow; again: () => void } {
  const [day, setDay] = useState<DayNow>(() => ({ ...read(), pass: 0 }));
  const again = useCallback(() => setDay((prev) => ({ ...read(), pass: prev.pass + 1 })), []);
  useEffect(() => {
    const tick = window.setInterval(() => setDay((prev) => ({ ...read(), pass: prev.pass })), 60_000);
    const vis = () => { if (document.visibilityState === "visible") again(); };
    const evs = [SYNCED_EVENT, LOG_QUEUED_EVENT, "focus"];
    evs.forEach((n) => window.addEventListener(n, again)); document.addEventListener("visibilitychange", vis);
    return () => { window.clearInterval(tick); evs.forEach((n) => window.removeEventListener(n, again));
      document.removeEventListener("visibilitychange", vis); };
  }, [again]);
  return { day, again };
}
export const hasTargets = (day: DayNow) => resolveDay(day.store, day.today).targets !== null;

/** Today's plan, checked against the person's rules. Null until every read is in, so no unchecked meal is named. */
export function useFoodToday(h: AccountHandle, { store, today, minutes, pass }: DayNow): { day: ResolvedDay; next: NextMeal | null } | null {
  const access = useRecipeAccess();
  const { accepted, acceptedError } = useAcceptedRecipes(today, access.enabled);
  const [elig, setElig] = useState<{ ids?: ReadonlySet<string>; failed: boolean } | null>(null);
  useEffect(() => {
    let live = true;
    loadEligibleLocalFoodIds(h, loadStore().foods).then(
      (ids) => { if (live && isCurrent(h)) setElig({ ids, failed: false }); },
      () => { if (live) setElig((held) => ({ ids: held?.ids, failed: true })); });
    return () => { live = false; };
  }, [h, pass]);
  if (!elig || access.loading || (access.enabled && accepted?.date !== today && acceptedError === null)) return null;
  const reviewed = store.settings.ruleReviewReady === true;
  const { args } = todayResolveInputs(store, today, {
    eligibleFoodIds: elig.ids, accepted, recipeAccessEnabled: access.enabled, ruleReviewReady: reviewed });
  const day = resolveDay(...args);
  const hold = !reviewed ? RULES_TO_REVIEW : elig.failed ? RULES_UNCHECKED
    : access.unavailable || acceptedError !== null ? RECIPES_UNREAD : null;
  return { day, next: nextMeal(day.slots, minutes, hold) };
}

export type Recovery = { settled: boolean; sleep: number | null; dynamic: LiquidDynamicResult | null };
/** Last night's sleep and the daily food adjustment, for show only. A failed read leaves that part out. */
export function useRecovery(h: AccountHandle, today: string, key: string): Recovery {
  const [held, setHeld] = useState<{ of: string; value: Recovery } | null>(null);
  const of = `${today}|${key}`;
  useEffect(() => {
    let live = true;
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    void Promise.allSettled([fetchSleep(h, shiftCalendarDay(today, -1), today), fetchDynamic(h, today, today, tz)]).then(([sleep, dynamic]) => {
      if (!live || !isCurrent(h)) return;
      setHeld({ of, value: { settled: true, sleep: sleep.status === "fulfilled" ? lastNight(sleep.value.value ?? [], today) : null,
        dynamic: dynamic.status === "fulfilled" ? dynamic.value.value : null } });
    });
    return () => { live = false; };
  }, [h, today, of]);
  return held?.of.startsWith(`${today}|`) ? { ...held.value, settled: held.of === of } : { settled: false, sleep: null, dynamic: null };
}
