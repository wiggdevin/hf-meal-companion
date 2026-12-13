"use client";

import {
  accountFetch, accountHandle, accountJson, assertCurrent, rethrowAccountChanged, type AccountHandle,
} from "@/lib/device/account";
import { syncOnce } from "@/lib/sync/client";
import { allOps } from "@/lib/sync/idb";
import type { AcceptedRecipeSelection, RecipePreviewResult } from "@/lib/shopping/preview-contract";
import { ruleMarkFromWire } from "@/lib/foods/rule-mark-wire";
import { RECIPE_UNCHECKED } from "@/lib/foods/rule-marks";
import { RecipeRulesUncheckedError, withRecipeRuleMark } from "@/lib/recipes/rule-mark-wire";

export { RecipeRulesUncheckedError };

/**
 * Whether this day's own edits have reached the server, pushing them first. The accept records the
 * slot as the server holds it: a swap still queued here would count as a newer choice and hide the
 * recipe the person just picked.
 */
async function dayEditsSaved(h: AccountHandle, date: string): Promise<boolean> {
  const queued = async () => (await allOps(h))
    .some((op) => op.entity === "plan_days" && op.entity_id === date);
  // A device that cannot read its outbox cannot have queued an edit in it either.
  const waiting = await queued().catch((cause) => { rethrowAccountChanged(cause); return false; });
  if (!waiting) return true;
  try {
    await syncOnce(h);
    // A pass already running read the outbox before this edit; one more sends it.
    if (await queued()) await syncOnce(h);
    return !await queued();
  } catch (cause) {
    rethrowAccountChanged(cause);
    return false;
  }
}

export async function previewRecipePlan(recipeId: string, date: string, slotId: string,
  servingFraction?: number, signal?: AbortSignal): Promise<RecipePreviewResult> {
  const h = accountHandle();
  if (!await dayEditsSaved(h, date)) {
    throw new Error("Your last change to this day hasn’t saved yet. Check your connection and try again.");
  }
  assertCurrent(h);
  signal?.throwIfAborted();
  const response = await accountFetch(h, `/api/recipes/${encodeURIComponent(recipeId)}/preview`, {
    method: "POST", headers: { "content-type": "application/json" }, cache: "no-store", signal,
    body: JSON.stringify({ date, slotId, ...(servingFraction === undefined ? {} : { servingFraction }) }),
  }, { budget: "commit" });
  if (response.status === 409) throw new Error("Your target or plan changed. Refresh and preview again.");
  if (response.status === 422) {
    // `recipe_rules_unchecked` / `recipe_ineligible` carry a plain sentence worth showing.
    const body = await accountJson<{ error?: unknown; message?: unknown; ruleMark?: unknown }>(h, response)
      .catch(() => null);
    const message = typeof body?.message === "string" && body.message.trim()
      ? body.message : "This recipe cannot be planned right now.";
    if (body?.error === "recipe_rules_unchecked") {
      const mark = ruleMarkFromWire(body.ruleMark);
      throw new RecipeRulesUncheckedError(message, mark?.verdict === "unknown" ? mark
        : { verdict: "unknown", reason: typeof body.message === "string" && body.message.trim()
          ? body.message : RECIPE_UNCHECKED });
    }
    throw new Error(message);
  }
  if (!response.ok) throw new Error(`Recipe preview failed (${response.status}).`);
  return withRecipeRuleMark(await accountJson<RecipePreviewResult>(h, response));
}

export async function acceptRecipePlan(recipeId: string, previewId: string,
  requestId: string, acceptApproximate: boolean): Promise<AcceptedRecipeSelection> {
  const h = accountHandle();
  const response = await accountFetch(h, `/api/recipes/${encodeURIComponent(recipeId)}/plan`, {
    method: "POST", headers: { "content-type": "application/json" }, cache: "no-store",
    body: JSON.stringify({ previewId, requestId, acceptApproximate }),
  }, { budget: "commit" });
  if (response.status === 409) throw new Error("This preview is stale. Preview the recipe again.");
  if (!response.ok) throw new Error(`Recipe could not be added (${response.status}).`);
  return withRecipeRuleMark((await accountJson<{ selection: AcceptedRecipeSelection }>(h, response)).selection);
}
