"use client";
/**
 * The planned recipes around the viewed day, for Today (moved out of app/page.tsx). Reads again on
 * a saved plan, a return to the page and a moved server rules token (`noteRulesToken`), and only the
 * latest read's answer is kept: an overtaken one carries revoked verdicts (JA-014).
 *
 * The event renders at once, before the new answer lands: the verdicts on screen were just revoked,
 * and a card drawn before that would still offer "Log".
 *
 * A read that failed, or a verdict judged under no known or other diet flags than the phone's, leaves
 * the recipes on "Checking…". Such a read is asked again after 30 s, then every 2 min, a bounded
 * number of times (`RecipeReader`'s steps); a sync pass uses the next of them at once. Back online or
 * back on the page, the count starts over. An eaten row carries no verdict by design and is never a
 * reason to ask.
 */
import { useCallback, useEffect, useState } from "react";
import { currentAccountOrNull } from "@/lib/device/account";
import { RECIPE_SELECTIONS_EVENT, SYNCED_EVENT } from "@/lib/foods/rules-epoch";
import { phoneRulesKey, RECIPE_AVOID_CHANGED, recipeRetryDelay } from "@/lib/recipes/recipe-freshness";
import { loadAcceptedRecipeSelections } from "@/lib/recipes/accepted-client";
import type { AcceptedRecipeSelection } from "@/lib/shopping/preview-contract";
import { shiftCalendarDate } from "@/lib/dates/range";

type Accepted = { date: string; rows: AcceptedRecipeSelection[] };

export function useAcceptedRecipes(viewedDate: string, enabled: boolean): {
  accepted: Accepted | null; acceptedError: string | null; clearAccepted: () => void;
} {
  const [accepted, setAccepted] = useState<Accepted | null>(null);
  const [acceptedError, setAcceptedError] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled || !viewedDate) return;
    const account = currentAccountOrNull();
    if (!account) return;
    let live = true;
    let latest = 0;
    let unanswered = false;
    let step = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () => {
      clearTimeout(timer);
      if (document.visibilityState === "hidden") return;
      const mine = ++latest;
      unanswered = false;
      const askAgain = () => {
        unanswered = true;
        const delay = recipeRetryDelay(step++);
        if (delay !== null) timer = setTimeout(load, delay);
      };
      const current = () => live && mine === latest && currentAccountOrNull()?.epoch === account.epoch;
      void loadAcceptedRecipeSelections(shiftCalendarDate(viewedDate, -3),
        shiftCalendarDate(viewedDate, 3)).then((rows) => {
        if (!current()) return;
        setAccepted({ date: viewedDate, rows }); setAcceptedError(null);
        const key = phoneRulesKey();
        if (rows.some((row) => row.ruleMark !== undefined && row.ruleMarkRulesKey !== key)) askAgain();
      }).catch((cause) => {
        if (!current()) return;
        askAgain();
        setAcceptedError(cause instanceof Error ? cause.message : "Accepted recipes could not load.");
      });
    };
    const read = () => { step = 0; load(); };
    // A fresh object, so every cache keyed on it (the calendar strip) is computed again too.
    const revoked = () => { setAccepted((held) => held && { ...held }); read(); };
    const synced = () => { if (unanswered && recipeRetryDelay(step) !== null) load(); };
    const online = () => { if (unanswered) read(); };
    read();
    window.addEventListener(RECIPE_SELECTIONS_EVENT, revoked);
    // An Avoid put from an open recipe holds its planned meal before any sync.
    window.addEventListener(RECIPE_AVOID_CHANGED, revoked);
    window.addEventListener(SYNCED_EVENT, synced);
    window.addEventListener("online", online);
    document.addEventListener("visibilitychange", read);
    return () => {
      live = false;
      clearTimeout(timer);
      window.removeEventListener(RECIPE_SELECTIONS_EVENT, revoked);
      window.removeEventListener(RECIPE_AVOID_CHANGED, revoked);
      window.removeEventListener(SYNCED_EVENT, synced);
      window.removeEventListener("online", online);
      document.removeEventListener("visibilitychange", read);
    };
  }, [viewedDate, enabled]);

  const clearAccepted = useCallback(() => { setAccepted(null); setAcceptedError(null); }, []);
  return { accepted, acceptedError, clearAccepted };
}
