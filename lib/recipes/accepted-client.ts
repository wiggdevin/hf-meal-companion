"use client";
import { accountFetch, accountHandle, accountJson } from "@/lib/device/account";
import type { AcceptedRecipeSelection } from "@/lib/shopping/preview-contract";
import { foodRulesEpoch, recipeVerdictEpoch } from "@/lib/foods/rules-epoch";
import { foodRulesKey } from "@/lib/foods/rule-marks";
import { formatUserError } from "@/lib/errors/user-message";

export async function loadAcceptedRecipeSelections(start: string, end: string): Promise<AcceptedRecipeSelection[]> {
  const h = accountHandle();
  // Stamp epochs before fetching so concurrent rule changes mark the result stale.
  const ruleMarkEpoch = foodRulesEpoch();
  const ruleMarkVerdictEpoch = recipeVerdictEpoch();
  const response = await accountFetch(h, `/api/recipes/plan?${new URLSearchParams({ start, end })}`,
    { cache: "no-store" }, { budget: "prefs" });
  if (!response.ok) {
    throw new Error(formatUserError({
      status: response.status, retryAfterHeader: response.headers.get("retry-after"),
      subject: "Accepted recipes", fallback: "Accepted recipes couldn't load. Try again.",
    }), { cause: response.status });
  }
  const body = await accountJson<{ selections: AcceptedRecipeSelection[]; ruleFlags?: unknown }>(h, response);
  const flags = Array.isArray(body.ruleFlags) ? body.ruleFlags.filter((f): f is string => typeof f === "string") : null;
  const ruleMarkRulesKey = flags ? foodRulesKey({ dietPrefs: { flags } }) : undefined;
  return body.selections.map(({ ruleMarkRulesKey: _wire, ...sel }) => {
    void _wire;
    return { ...sel, ruleMarkEpoch, ruleMarkVerdictEpoch, ...(ruleMarkRulesKey !== undefined ? { ruleMarkRulesKey } : {}) };
  });
}
