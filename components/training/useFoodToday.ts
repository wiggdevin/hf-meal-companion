"use client";
import { useCallback, useEffect, useState } from "react";
import { useAcceptedRecipes } from "@/components/today/useAcceptedRecipes";
import { isCurrent, type AccountHandle } from "@/lib/device/account";
import { loadEligibleLocalFoodIds } from "@/lib/foods/eligible-client";
import { BODY_CHANGED_EVENT } from "@/lib/health/body-changed";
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
import { msUntilNextLocalDay } from "@/lib/targets/day-roll";
import { nextMeal, type NextMeal } from "@/lib/today/board";
import { shiftCalendarDay } from "@/lib/today/calendar";
import { todayResolveInputs } from "@/lib/today/resolve-inputs";
import { lastNight } from "@/lib/training/day-brief";
import type { ResolvedDay, RuleMark, Store } from "@/lib/types";

const RECIPES_UNREAD: RuleMark = { verdict: "unknown", reason: "Your planned recipes could not be checked just now." };
export type DayNow = { store: Store; today: string; minutes: number; pass: number };
const read = () => { const n = new Date(); return { store: loadStore(), today: todayIso(), minutes: n.getHours() * 60 + n.getMinutes() }; };

/** The phone's day, read again each minute, and in full (`pass`) after a sync, a log, a saved night or a return to the screen.
 * A return sends focus and visibility together: they make one pass. */
export function useDayNow(): { day: DayNow; again: () => void } {
  const [day, setDay] = useState<DayNow>(() => ({ ...read(), pass: 0 }));
  const again = useCallback(() => setDay((prev) => ({ ...read(), pass: prev.pass + 1 })), []);
  useEffect(() => {
    const tick = window.setInterval(() => setDay((prev) => ({ ...read(), pass: prev.pass })), 60_000);
    let soon = 0;
    const once = () => { window.clearTimeout(soon); soon = window.setTimeout(again, 50); };
    const vis = () => { if (document.visibilityState === "visible") once(); };
    const evs = [SYNCED_EVENT, LOG_QUEUED_EVENT, BODY_CHANGED_EVENT, "focus"];
    evs.forEach((n) => window.addEventListener(n, once)); document.addEventListener("visibilitychange", vis);
    return () => { window.clearInterval(tick); window.clearTimeout(soon); evs.forEach((n) => window.removeEventListener(n, once));
      document.removeEventListener("visibilitychange", vis); };
  }, [again]);
  return { day, again };
}
export const hasTargets = (day: DayNow) => resolveDay(day.store, day.today).targets !== null;

export type FoodToday = { day: ResolvedDay; next: NextMeal | null; checking: boolean };
/** Today's plan, checked against the person's rules. Null until every read is in; `checking` while they are read again, when no meal may be named. */
export function useFoodToday(h: AccountHandle, { store, today, minutes, pass }: DayNow): FoodToday | null {
  const access = useRecipeAccess();
  const { accepted, acceptedError } = useAcceptedRecipes(today, access.enabled);
  const [elig, setElig] = useState<{ pass: number; ids?: ReadonlySet<string>; failed: boolean } | null>(null);
  useEffect(() => {
    let live = true;
    loadEligibleLocalFoodIds(h, loadStore().foods).then(
      (ids) => { if (live && isCurrent(h)) setElig({ pass, ids, failed: false }); },
      () => { if (live) setElig((held) => ({ pass, ids: held?.ids, failed: true })); });
    return () => { live = false; };
  }, [h, pass]);
  if (!elig || access.loading || (access.enabled && accepted?.date !== today && acceptedError === null)) return null;
  const reviewed = store.settings.ruleReviewReady === true;
  const { args } = todayResolveInputs(store, today, {
    eligibleFoodIds: elig.ids, accepted, recipeAccessEnabled: access.enabled, ruleReviewReady: reviewed });
  const day = resolveDay(...args);
  const hold = !reviewed ? RULES_TO_REVIEW : elig.failed ? RULES_UNCHECKED
    : access.unavailable || acceptedError !== null ? RECIPES_UNREAD : null;
  return { day, next: nextMeal(day.slots, minutes, hold), checking: elig.pass !== pass };
}

export type Recovery = {
  settled: boolean; sleep: number | null; sleepUnread: boolean;
  /** The account's answer for today, never a stored one: null when it could not be read just now. */
  dynamic: LiquidDynamicResult | null;
  /** A fresh answer that no daily adjustment runs, so a training day cannot come on top of one. */
  unadjusted: boolean;
};
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const NOTHING: Recovery = { settled: false, sleep: null, sleepUnread: false, dynamic: null, unadjusted: false };
async function readDynamic(h: AccountHandle, today: string): Promise<Pick<Recovery, "dynamic" | "unadjusted">> {
  const { value, offline, disabled } = await fetchDynamic(h, today, today, zone());
  const dynamic = !offline && value?.date === today ? value : null;
  return { dynamic, unadjusted: (!offline && disabled) || dynamic?.status === "off" };
}
/** Asked again right before food is moved to a training day. */
export const stillUnadjusted = (h: AccountHandle, today: string): Promise<boolean> => readDynamic(h, today).then((r) => r.unadjusted);

/** Last night's sleep and the daily food adjustment, read again whenever `key` changes. Until the new answer is in, the last one of the day stands. */
export function useRecovery(h: AccountHandle, today: string, key: string): Recovery {
  const [held, setHeld] = useState<{ day: string; key: string; value: Recovery } | null>(null);
  const day = `${h.userId}|${today}`;
  useEffect(() => {
    let live = true;
    void Promise.allSettled([fetchSleep(h, shiftCalendarDay(today, -1), today), readDynamic(h, today)]).then(([sleep, dynamic]) => {
      if (!live || !isCurrent(h)) return;
      const read = sleep.status === "fulfilled" ? sleep.value : null;
      setHeld({ day, key, value: { settled: true, sleep: lastNight(read?.value ?? [], today), sleepUnread: read === null || (read.offline && read.value === null),
        ...(dynamic.status === "fulfilled" ? dynamic.value : { dynamic: null, unadjusted: false }) } });
    });
    return () => { live = false; };
  }, [h, today, day, key]);
  return held?.day === day ? { ...held.value, settled: held.key === key } : NOTHING;
}

/** The local date, moved on at midnight and on a return to the screen. */
export function useToday(): string {
  const [today, setToday] = useState(todayIso);
  useEffect(() => {
    let timer = 0;
    const look = () => { setToday(todayIso()); window.clearTimeout(timer); timer = window.setTimeout(look, msUntilNextLocalDay()); };
    look(); window.addEventListener("focus", look); document.addEventListener("visibilitychange", look);
    return () => { window.clearTimeout(timer); window.removeEventListener("focus", look); document.removeEventListener("visibilitychange", look); };
  }, []);
  return today;
}
