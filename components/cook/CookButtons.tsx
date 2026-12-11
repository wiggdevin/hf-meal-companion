"use client";
/**
 * The two ways into Cook mode (Phase 20 2a R5, D10):
 *
 * - `RecipeCookButton`, in a recipe's details (the carousel and the result card). Amounts are the
 *   accepted snapshot only when exactly one selection of this revision is on the viewed date, else
 *   one serving. Swaps come along only after the D11 re-check passes; a failed one clears them.
 * - `TodayCookButton`, under an accepted recipe meal on Today: that selection's own snapshot, by its
 *   id, and the recipe's current steps.
 */
import { useState } from "react";
import CookMode, { type CookStep } from "@/components/cook/CookMode";
import Button from "@/components/ui/Button";
import { currentAccountOrNull, isCurrent } from "@/lib/device/account";
import { getCatalogRecipe } from "@/lib/recipe-catalog-client";
import type { CatalogRecipe } from "@/lib/recipe-catalog/types";
import { loadAcceptedRecipeSelections } from "@/lib/recipes/accepted-client";
import { recipeViewAmounts, selectionAmounts, withSwaps } from "@/lib/recipes/cook-amounts";
import { recheckSwaps } from "@/lib/recipes/swap-client";
import type { AppliedSwap } from "@/lib/recipes/swap-contract";
import { localToday } from "@/lib/shopping/labels";
import type { AcceptedRecipeSelection } from "@/lib/shopping/preview-contract";

type Open = { title: string; lines: Parameters<typeof CookMode>[0]["lines"]; steps: CookStep[]; note: string | null };

export const ONE_SERVING_NOTE = "Amounts for one serving.";
export const PLANNED_NOTE = "Amounts for the serving you planned.";
export const SWAPS_CLEARED_NOTE = "Your swaps were cleared: they could not be checked against your current food rules.";

export function RecipeCookButton({ recipe, date, swaps, onSwapsCleared, loadSelections = loadAcceptedRecipeSelections }: {
  recipe: Pick<CatalogRecipe, "recipeId" | "revisionId" | "name" | "ingredients" | "servings" | "steps">;
  date?: string; swaps: readonly AppliedSwap[]; onSwapsCleared: () => void;
  loadSelections?: (start: string, end: string) => Promise<AcceptedRecipeSelection[]>;
}) {
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<Open | null>(null);
  async function start() {
    const account = currentAccountOrNull();
    const day = date ?? localToday();
    setBusy(true);
    try {
      const selections = await loadSelections(day, day).catch(() => null);
      let kept: readonly AppliedSwap[] = [];
      let cleared = false;
      if (swaps.length > 0) {
        const checked = account ? await recheckSwaps(account, recipe, swaps) : null;
        if (checked) kept = checked;
        else { cleared = true; onSwapsCleared(); }
      }
      if (account && !isCurrent(account)) return;
      const amounts = recipeViewAmounts(recipe, selections, day);
      setOpen({ title: recipe.name, lines: withSwaps(amounts.lines, kept), steps: [...recipe.steps],
        note: [amounts.basis === "selection" ? PLANNED_NOTE : ONE_SERVING_NOTE, cleared ? SWAPS_CLEARED_NOTE : null]
          .filter(Boolean).join(" ") });
    } finally {
      setBusy(false);
    }
  }
  return <>
    <Button variant="secondary" status={busy ? "pending" : undefined} disabled={busy} onClick={() => void start()}>Cook</Button>
    {open && <CookMode {...open} onExit={() => setOpen(null)} />}
  </>;
}

export const NEWER_STEPS_NOTE = "The steps are from a newer version of this recipe.";

/** The accepted selection behind a Today slot, matched as the eat flow matches it. */
export function acceptedForSlot(rows: readonly AcceptedRecipeSelection[] | null, date: string, slotId: string,
  mealId: string | undefined): AcceptedRecipeSelection | null {
  return rows?.find((row) => row.localDate === date && row.slotId === slotId
    && mealId === `recipe:${row.recipeRevisionId}`) ?? null;
}

export function TodayCookButton({ rows, date, slotId, mealId, readRecipe = getCatalogRecipe }: {
  rows: readonly AcceptedRecipeSelection[] | null; date: string; slotId: string; mealId: string | undefined;
  readRecipe?: (recipeId: string) => Promise<Pick<CatalogRecipe, "revisionId" | "steps">>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<Open | null>(null);
  const selection = acceptedForSlot(rows, date, slotId, mealId);
  if (!selection || !rows) return null;
  const chosen = selection;
  const all = rows;
  async function start() {
    const account = currentAccountOrNull();
    setBusy(true); setError(null);
    try {
      const recipe = await readRecipe(chosen.recipeId);
      if (account && !isCurrent(account)) return;
      const amounts = selectionAmounts(all, chosen.id);
      if (!amounts) return;
      setOpen({ title: chosen.recipeName, lines: amounts.lines, steps: [...recipe.steps],
        note: [PLANNED_NOTE, recipe.revisionId === chosen.recipeRevisionId ? null : NEWER_STEPS_NOTE].filter(Boolean).join(" ") });
    } catch {
      if (!account || isCurrent(account)) setError("The recipe's steps could not load. Try again.");
    } finally {
      setBusy(false);
    }
  }
  return <div className="flex flex-wrap items-center gap-2 px-1 pt-2">
    <Button variant="secondary" size="sm" status={busy ? "pending" : undefined} disabled={busy}
      onClick={() => void start()}>{`Cook ${chosen.recipeName}`}</Button>
    {error && <p role="alert" className="m-0 text-tiny text-muted">{error}</p>}
    {open && <CookMode {...open} onExit={() => setOpen(null)} />}
  </div>;
}
