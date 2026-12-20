"use client";
import { accountFetch, accountHandle, accountJson, assertCurrent } from "@/lib/device/account";
import { dayEditsSaved } from "@/lib/sync/day-edits";
import type { AcceptedRecipeSelection, RecipePreviewResult } from "@/lib/shopping/preview-contract";
import { ruleMarkFromWire } from "@/lib/foods/rule-mark-wire";
import { RECIPE_UNCHECKED } from "@/lib/foods/rule-marks";
import { RecipeRulesUncheckedError, withRecipeRuleMark } from "@/lib/recipes/rule-mark-wire";
import { httpUserError, jsonInit, readBodyOrEmpty } from "@/lib/client-http";
export { RecipeRulesUncheckedError };
export async function previewRecipePlan(
  recipeId: string, date: string, slotId: string, servingFraction?: number, signal?: AbortSignal,
): Promise<RecipePreviewResult> {
  const h = accountHandle();
  if (!await dayEditsSaved(h, date)) {
    throw new Error("Your last change to this day hasn’t saved yet. Check your connection and try again.");
  }
  assertCurrent(h);
  signal?.throwIfAborted();
  const res = await accountFetch(h, `/api/recipes/${encodeURIComponent(recipeId)}/preview`,
    jsonInit("POST", { date, slotId, ...(servingFraction === undefined ? {} : { servingFraction }) }, { cache: "no-store", signal }),
    { budget: "commit" });
  if (res.status === 409) throw new Error("Your target or plan changed. Refresh and preview again.");
  if (res.status === 422) {
    const body = await readBodyOrEmpty<{ error?: unknown; message?: unknown; ruleMark?: unknown }>(h, res);
    const message = typeof body?.message === "string" && body.message.trim() ? body.message : "This recipe cannot be planned right now.";
    if (body?.error === "recipe_rules_unchecked") {
      const mark = ruleMarkFromWire(body.ruleMark);
      throw new RecipeRulesUncheckedError(message, mark?.verdict === "unknown" ? mark : { verdict: "unknown", reason: typeof body.message === "string" && body.message.trim() ? body.message : RECIPE_UNCHECKED });
    }
    throw new Error(message);
  }
  if (!res.ok) throw new Error(httpUserError(res, "Recipe preview", "Recipe preview couldn't load. Try again."));
  return withRecipeRuleMark(await accountJson<RecipePreviewResult>(h, res));
}
export async function acceptRecipePlan(
  recipeId: string, previewId: string, requestId: string, acceptApproximate: boolean,
): Promise<AcceptedRecipeSelection> {
  const h = accountHandle();
  const res = await accountFetch(h, `/api/recipes/${encodeURIComponent(recipeId)}/plan`,
    jsonInit("POST", { previewId, requestId, acceptApproximate }, { cache: "no-store" }), { budget: "commit" });
  if (res.status === 409) throw new Error("This preview is stale. Preview the recipe again.");
  if (!res.ok) throw new Error(httpUserError(res, "This recipe", "This recipe couldn't be added. Try again."));
  return withRecipeRuleMark((await accountJson<{ selection: AcceptedRecipeSelection }>(h, res)).selection);
}
