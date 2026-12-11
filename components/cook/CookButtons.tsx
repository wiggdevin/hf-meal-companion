"use client";
/**
 * The two ways into Cook mode (Phase 20 2a R5, D10):
 *
 * - `RecipeCookButton`, in a recipe's details (the carousel and the result card). Amounts are the
 *   accepted snapshot only when exactly one selection of this revision is on the viewed date, else
 *   one serving. Swaps come along only after the D11 re-check passes, run through the view's own
 *   swap lifecycle; a failed one clears them, and a clear or Reset while Cook opens or is open drops them.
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
import type { SwapLifecycle } from "@/components/recipes-hub/IngredientSwap";
import { localToday } from "@/lib/shopping/labels";
import type { AcceptedRecipeSelection } from "@/lib/shopping/preview-contract";

type Open = { title: string; lines: Parameters<typeof CookMode>[0]["lines"]; steps: CookStep[]; note: string | null };

export const ONE_SERVING_NOTE = "Amounts for one serving.";
export const PLANNED_NOTE = "Amounts for the serving you planned.";
export const SWAPS_CLEARED_NOTE = "Your swaps were cleared: they could not be checked against your current food rules.";

const NO_SWAPS: SwapLifecycle = { swaps: [], version: 0, recheck: async () => null };

export function RecipeCookButton({ recipe, date, swaps = NO_SWAPS, loadSelections = loadAcceptedRecipeSelections }: {
  recipe: Pick<CatalogRecipe, "recipeId" | "revisionId" | "name" | "ingredients" | "servings" | "steps">;
  date?: string;
  /** The recipe view's live swaps (`useRecipeSwaps`); Cook shows them only while that set stands. */
  swaps?: SwapLifecycle;
  loadSelections?: (start: string, end: string) => Promise<AcceptedRecipeSelection[]>;
}) {
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<(Omit<Open, "note"> & { version: number; basis: string; cleared: boolean }) | null>(null);
  async function start() {
    const account = currentAccountOrNull();
    const day = date ?? localToday();
    setBusy(true);
    try {
      const selections = await loadSelections(day, day).catch(() => null);
      // The re-check runs through the view's own lifecycle: a failure clears the view's swaps too.
      const checked = await swaps.recheck();
      if (account && !isCurrent(account)) return;
      const amounts = recipeViewAmounts(recipe, selections, day);
      setOpen({ title: recipe.name, lines: amounts.lines, steps: [...recipe.steps], version: checked?.version ?? -1,
        basis: amounts.basis === "selection" ? PLANNED_NOTE : ONE_SERVING_NOTE, cleared: checked?.cleared ?? false });
    } finally {
      setBusy(false);
    }
  }
  // Lines follow the live set: a clear or Reset (a new version) while opening or open drops every swap.
  const live = open && open.version === swaps.version ? swaps.swaps : [];
  const cleared = open !== null && (open.cleared || (open.version !== -1 && open.version !== swaps.version));
  return <>
    <Button variant="secondary" status={busy ? "pending" : undefined} disabled={busy} onClick={() => void start()}>Cook</Button>
    {open && <CookMode title={open.title} lines={withSwaps(open.lines, live)} steps={open.steps}
      note={[open.basis, cleared ? SWAPS_CLEARED_NOTE : null].filter(Boolean).join(" ")} onExit={() => setOpen(null)} />}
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
