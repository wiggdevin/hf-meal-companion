"use client";
/**
 * The two ways into Cook mode (Phase 20 2a R5, D10):
 *
 * - `RecipeCookButton`, in a recipe's details (the carousel and the result card). Amounts are the
 *   accepted snapshot only when exactly one selection of this revision is on the viewed date, else
 *   one serving. Swaps come along only after the D11 re-check passes, run through the view's own
 *   swap lifecycle; a failed one clears them, and a clear or Reset while Cook opens or is open drops them.
 * - `TodayCookButton`, under an accepted recipe meal on Today: that selection's own snapshot, by its
 *   id, and the steps of the revision it pinned, from the same selection read.
 */
import { useState } from "react";
import CookMode, { type CookStep } from "@/components/cook/CookMode";
import Button from "@/components/ui/Button";
import { currentAccountOrNull, isCurrent } from "@/lib/device/account";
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

export const STEPS_UNAVAILABLE_NOTE = "This meal's steps could not load.";

/** The accepted selection behind a Today slot, matched as the eat flow matches it. */
export function acceptedForSlot(rows: readonly AcceptedRecipeSelection[] | null, date: string, slotId: string,
  mealId: string | undefined): AcceptedRecipeSelection | null {
  return rows?.find((row) => row.localDate === date && row.slotId === slotId
    && mealId === `recipe:${row.recipeRevisionId}`) ?? null;
}

/** The pinned revision's method from the selection read, or null when it is absent or malformed. */
export function pinnedSteps(selection: Pick<AcceptedRecipeSelection, "steps">): CookStep[] | null {
  const steps: unknown = selection.steps;
  if (!Array.isArray(steps) || steps.length === 0) return null;
  const valid = steps.every((step) => typeof step === "object" && step !== null
    && Number.isFinite((step as CookStep).seq) && typeof (step as CookStep).text === "string");
  return valid ? steps.map((step: CookStep) => ({ seq: step.seq, text: step.text })) : null;
}

/**
 * Cook for one accepted selection: its own snapshot, by id, and the steps of the revision it pinned
 * (never the recipe's current method). Mount it keyed by date and selection id (`SlotCook`), so an
 * open Cook never carries onto another day or a replaced selection.
 */
export function TodayCookButton({ rows, selection }: {
  rows: readonly AcceptedRecipeSelection[]; selection: AcceptedRecipeSelection;
}) {
  const [open, setOpen] = useState<Open | null>(null);
  function start() {
    const amounts = selectionAmounts(rows, selection.id);
    if (!amounts) return;
    const steps = pinnedSteps(selection);
    setOpen({ title: selection.recipeName, lines: amounts.lines, steps: steps ?? [],
      note: [PLANNED_NOTE, steps ? null : STEPS_UNAVAILABLE_NOTE].filter(Boolean).join(" ") });
  }
  return <div className="flex flex-wrap items-center gap-2 px-1 pt-2">
    <Button variant="secondary" size="sm" onClick={start}>{`Cook ${selection.recipeName}`}</Button>
    {open && <CookMode {...open} onExit={() => setOpen(null)} />}
  </div>;
}
