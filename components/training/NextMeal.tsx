"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useAcceptedRecipes } from "@/components/today/useAcceptedRecipes";
import CardFrame from "@/components/ui/CardFrame";
import RuleMark from "@/components/ui/RuleMark";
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
import type { RuleMark as RuleMarkValue } from "@/lib/types";

const RECIPES_UNREAD: RuleMarkValue = { verdict: "unknown", reason: "Your planned recipes could not be checked just now." };
/** After a session finished today: the next planned meal, checked against the person's rules. */
export default function NextMealRow({ h, endedAt }: { h: AccountHandle; endedAt: string | null }) {
  const read = () => { const n = new Date(); return { store: loadStore(), today: todayIso(), minutes: n.getHours() * 60 + n.getMinutes() }; };
  const [day, setDay] = useState(() => ({ ...read(), pass: 0 }));
  useEffect(() => {
    const again = () => setDay((prev) => ({ ...read(), pass: prev.pass + 1 }));
    const tick = window.setInterval(() => setDay((prev) => ({ ...read(), pass: prev.pass })), 60_000);
    const vis = () => { if (document.visibilityState === "visible") again(); };
    const evs = [SYNCED_EVENT, LOG_QUEUED_EVENT, "focus"];
    evs.forEach((n) => window.addEventListener(n, again)); document.addEventListener("visibilitychange", vis);
    return () => { window.clearInterval(tick); evs.forEach((n) => window.removeEventListener(n, again));
      document.removeEventListener("visibilitychange", vis); };
  }, []);
  if (endedAt === null || localIsoDate(new Date(endedAt)) !== day.today) return null;
  if (resolveDay(day.store, day.today).targets === null) return null;
  return <NextMealBody h={h} day={day} />;
}
function NextMealBody({ h, day }: { h: AccountHandle; day: { store: ReturnType<typeof loadStore>; today: string; minutes: number; pass: number } }) {
  const { store, today, minutes, pass } = day;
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
  const frame = { as: "section", size: "sm", "aria-label": "Next meal" } as const;
  if (!elig || access.loading || (access.enabled && accepted?.date !== today && acceptedError === null)) {
    return <CardFrame {...frame} title="Next meal" meta="Checking your plan" />;
  }
  const reviewed = store.settings.ruleReviewReady === true;
  const { args } = todayResolveInputs(store, today, {
    eligibleFoodIds: elig.ids, accepted, recipeAccessEnabled: access.enabled, ruleReviewReady: reviewed, });
  const { slots } = resolveDay(...args);
  const hold = !reviewed ? RULES_TO_REVIEW : elig.failed ? RULES_UNCHECKED
    : access.unavailable || acceptedError !== null ? RECIPES_UNREAD : null;
  const next = nextMeal(slots, minutes, hold);
  const words = next?.name ?? (slots.some((s) => s.meal) ? "Every planned meal is logged" : "Nothing planned yet");
  return <CardFrame {...frame} title={next ? `Next meal, ${clock12(next.time)}` : "Next meal"}>
    <div className="flex items-center gap-3">
      <p className="m-0 min-w-0 flex-1 break-words text-body text-charcoal">{words}</p>
      <Link href="/" className="inline-flex min-h-11 shrink-0 items-center px-2 text-body text-charcoal underline">Open Today</Link>
    </div><RuleMark mark={next?.mark} />
  </CardFrame>;
}
