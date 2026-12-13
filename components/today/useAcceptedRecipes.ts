"use client";
/**
 * The planned recipes around the viewed day, for Today (moved out of app/page.tsx). Reads again on
 * a saved plan, a return to the page and a moved server rules token (`noteRulesToken`), and only the
 * latest read's answer is kept: an overtaken one carries revoked verdicts (JA-014).
 *
 * The event renders at once, before the new answer lands: the verdicts on screen were just revoked,
 * and a card drawn before that would still offer "Log".
 *
 * A read that failed, or that could not say which diet flags it judged under (the server could not
 * read the rules), leaves the recipes on "Checking…". Each later sync pass asks again until one answers.
 */
import { useCallback, useEffect, useState } from "react";
import { currentAccountOrNull } from "@/lib/device/account";
import { RECIPE_SELECTIONS_EVENT, SYNCED_EVENT } from "@/lib/foods/rules-epoch";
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
    const read = () => {
      if (document.visibilityState === "hidden") return;
      const mine = ++latest;
      unanswered = false;
      const current = () => live && mine === latest && currentAccountOrNull()?.epoch === account.epoch;
      void loadAcceptedRecipeSelections(shiftCalendarDate(viewedDate, -3),
        shiftCalendarDate(viewedDate, 3)).then((rows) => {
        if (!current()) return;
        unanswered = rows.some((row) => row.ruleMarkRulesKey === undefined);
        setAccepted({ date: viewedDate, rows }); setAcceptedError(null);
      }).catch((cause) => {
        if (!current()) return;
        unanswered = true;
        setAcceptedError(cause instanceof Error ? cause.message : "Accepted recipes could not load.");
      });
    };
    // A fresh object, so every cache keyed on it (the calendar strip) is computed again too.
    const revoked = () => { setAccepted((held) => held && { ...held }); read(); };
    const synced = () => { if (unanswered) read(); };
    read();
    window.addEventListener(RECIPE_SELECTIONS_EVENT, revoked);
    window.addEventListener(SYNCED_EVENT, synced);
    document.addEventListener("visibilitychange", read);
    return () => {
      live = false;
      window.removeEventListener(RECIPE_SELECTIONS_EVENT, revoked);
      window.removeEventListener(SYNCED_EVENT, synced);
      document.removeEventListener("visibilitychange", read);
    };
  }, [viewedDate, enabled]);

  const clearAccepted = useCallback(() => { setAccepted(null); setAcceptedError(null); }, []);
  return { accepted, acceptedError, clearAccepted };
}
