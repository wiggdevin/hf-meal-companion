"use client";

import { useCallback, useEffect, useState } from "react";
import { currentAccountOrNull } from "@/lib/device/account";
import { RECIPE_SELECTIONS_EVENT, SYNCED_EVENT } from "@/lib/foods/rules-epoch";
import { phoneRulesKey, RECIPE_AVOID_CHANGED, recipeRetryDelay } from "@/lib/recipes/recipe-freshness";
import { loadAcceptedRecipeSelections } from "@/lib/recipes/accepted-client";
import type { AcceptedRecipeSelection } from "@/lib/shopping/preview-contract";
import { shiftCalendarDate } from "@/lib/dates/range";

type Accepted = { date: string; rows: AcceptedRecipeSelection[] };

/** Loads planned recipes around `viewedDate`, retrying pending/failed verdicts and dropping stale responses. */
export function useAcceptedRecipes(viewedDate: string, enabled: boolean): {
  accepted: Accepted | null; acceptedError: string | null; clearAccepted: () => void;
} {
  const [accepted, setAccepted] = useState<Accepted | null>(null);
  const [acceptedError, setAcceptedError] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled || !viewedDate) return;
    const account = currentAccountOrNull();
    if (!account) return;
    let live = true, latest = 0, unanswered = false, step = 0, timer: ReturnType<typeof setTimeout> | undefined;
    const load = () => {
      clearTimeout(timer);
      if (document.visibilityState === "hidden") return;
      const mine = ++latest; unanswered = false;
      const askAgain = () => { unanswered = true; const d = recipeRetryDelay(step++); if (d !== null) timer = setTimeout(load, d); };
      const current = () => live && mine === latest && currentAccountOrNull()?.epoch === account.epoch;
      void loadAcceptedRecipeSelections(shiftCalendarDate(viewedDate, -3), shiftCalendarDate(viewedDate, 3))
        .then((rows) => {
          if (!current()) return;
          setAccepted({ date: viewedDate, rows }); setAcceptedError(null);
          if (rows.some((r) => r.ruleMark !== undefined && r.ruleMarkRulesKey !== phoneRulesKey())) askAgain();
        }).catch((cause) => {
          if (!current()) return;
          askAgain(); setAcceptedError(cause instanceof Error ? cause.message : "Accepted recipes could not load.");
        });
    };
    const read = () => { step = 0; load(); };
    const revoked = () => { setAccepted((held) => held && { ...held }); read(); };
    const synced = () => { if (unanswered && recipeRetryDelay(step) !== null) load(); };
    const online = () => { if (unanswered) read(); };
    read();
    window.addEventListener(RECIPE_SELECTIONS_EVENT, revoked); window.addEventListener(RECIPE_AVOID_CHANGED, revoked);
    window.addEventListener(SYNCED_EVENT, synced); window.addEventListener("online", online);
    document.addEventListener("visibilitychange", read);
    return () => {
      live = false; clearTimeout(timer);
      window.removeEventListener(RECIPE_SELECTIONS_EVENT, revoked); window.removeEventListener(RECIPE_AVOID_CHANGED, revoked);
      window.removeEventListener(SYNCED_EVENT, synced); window.removeEventListener("online", online);
      document.removeEventListener("visibilitychange", read);
    };
  }, [viewedDate, enabled]);
  const clearAccepted = useCallback(() => { setAccepted(null); setAcceptedError(null); }, []);
  return { accepted, acceptedError, clearAccepted };
}
