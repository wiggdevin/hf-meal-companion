"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import CardFrame from "@/components/ui/CardFrame";
import RuleMark from "@/components/ui/RuleMark";
import { useAcceptedRecipes } from "@/components/today/useAcceptedRecipes";
import { isCurrent, type AccountHandle } from "@/lib/device/account";
import { loadEligibleLocalFoodIds } from "@/lib/foods/eligible-client";
import { LOG_QUEUED_EVENT } from "@/lib/log-commit-client";
import { useRecipeAccess } from "@/lib/recipe-access-client";
import { clock12 } from "@/lib/recipes-hub/put-in-meal";
import { resolveDay } from "@/lib/resolve";
import { RULES_TO_REVIEW, RULES_UNCHECKED } from "@/lib/rule-mark";
import { localIsoDate, todayIso } from "@/lib/settings/date";
import { loadStore } from "@/lib/store";
import { SYNCED_EVENT } from "@/lib/sync/client";
import { nextMeal } from "@/lib/today/board";
import { todayResolveInputs } from "@/lib/today/resolve-inputs";
import type { RuleMark as RuleMarkValue, Store } from "@/lib/types";

/** The plan on this screen may not be the plan Today shows: a planned recipe could not be read. */
const RECIPES_UNREAD: RuleMarkValue = { verdict: "unknown", reason: "Your planned recipes could not be checked just now." };

/**
 * This phone's copy of the day, read again when a sync, a log or a return to the app can have changed it.
 * The clock alone also moves it, as on Today: that reads the phone only and asks the server nothing.
 */
function useStoredDay(): { store: Store; today: string; minutes: number; pass: number } {
  const read = () => {
    const now = new Date();
    return { store: loadStore(), today: todayIso(), minutes: now.getHours() * 60 + now.getMinutes() };
  };
  const [day, setDay] = useState(() => ({ ...read(), pass: 0 }));
  useEffect(() => {
    const again = () => setDay((held) => ({ ...read(), pass: held.pass + 1 }));
    const tick = window.setInterval(() => setDay((held) => ({ ...read(), pass: held.pass })), 60_000);
    const visible = () => { if (document.visibilityState === "visible") again(); };
    const events = [SYNCED_EVENT, LOG_QUEUED_EVENT, "focus"];
    events.forEach((name) => window.addEventListener(name, again));
    document.addEventListener("visibilitychange", visible);
    return () => {
      window.clearInterval(tick);
      events.forEach((name) => window.removeEventListener(name, again));
      document.removeEventListener("visibilitychange", visible);
    };
  }, []);
  return day;
}

/**
 * The meal that comes after a session that ended today (JE-018). It is the one Today shows: the same
 * day, the same verified foods and planned recipes, the same rule mark. It only points there; the
 * meal is reviewed and logged on Today. Nothing shows for an older session or an account with no target.
 */
export default function NextMealRow({ h, endedAt }: { h: AccountHandle; endedAt: string | null }) {
  const day = useStoredDay();
  if (endedAt === null || localIsoDate(new Date(endedAt)) !== day.today) return null;
  if (resolveDay(day.store, day.today).targets === null) return null;
  return <Row h={h} day={day} />;
}

function Row({ h, day }: { h: AccountHandle; day: ReturnType<typeof useStoredDay> }) {
  const { store, today, minutes, pass } = day;
  const access = useRecipeAccess();
  const { accepted, acceptedError } = useAcceptedRecipes(today, access.enabled);
  // `ids` outlives a later read that fails, as on Today; `failed` then says nobody checked just now.
  const [eligible, setEligible] = useState<{ ids?: ReadonlySet<string>; failed: boolean } | null>(null);
  useEffect(() => {
    let live = true;
    loadEligibleLocalFoodIds(h, loadStore().foods).then(
      (ids) => { if (live && isCurrent(h)) setEligible({ ids, failed: false }); },
      () => { if (live) setEligible((held) => ({ ids: held?.ids, failed: true })); });
    return () => { live = false; };
  }, [h, pass]);

  const recipesRead = !access.loading && (!access.enabled || accepted?.date === today || acceptedError !== null);
  const frame = { as: "section", size: "sm", "aria-label": "Next meal" } as const;
  if (eligible === null || !recipesRead) return <CardFrame {...frame} title="Next meal" meta="Checking your plan" />;

  const reviewed = store.settings.ruleReviewReady === true;
  const { args } = todayResolveInputs(store, today, { eligibleFoodIds: eligible.ids, accepted,
    recipeAccessEnabled: access.enabled, ruleReviewReady: reviewed });
  const { slots } = resolveDay(...args);
  const hold = !reviewed ? RULES_TO_REVIEW : eligible.failed ? RULES_UNCHECKED
    : access.unavailable || acceptedError !== null ? RECIPES_UNREAD : null;
  const next = nextMeal(slots, minutes, hold);
  const words = next?.name ?? (slots.some((slot) => slot.meal) ? "Every planned meal is logged" : "Nothing planned yet");
  return <CardFrame {...frame} title={next ? `Next meal, ${clock12(next.time)}` : "Next meal"}>
    <div className="flex items-center gap-3">
      <p className="m-0 min-w-0 flex-1 break-words text-body text-charcoal">{words}</p>
      <Link href="/" className="inline-flex min-h-11 shrink-0 items-center px-2 text-body text-charcoal underline">Open Today</Link>
    </div>
    <RuleMark mark={next?.mark} />
  </CardFrame>;
}
