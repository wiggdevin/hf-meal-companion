"use client";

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
export const STEPS_UNAVAILABLE_NOTE = "This meal's steps could not load.";
const NO_SWAPS: SwapLifecycle = { swaps: [], version: 0, recheck: async () => null };

export function RecipeCookButton({ recipe, date, swaps = NO_SWAPS, loadSelections = loadAcceptedRecipeSelections }: {
  recipe: Pick<CatalogRecipe, "recipeId" | "revisionId" | "name" | "ingredients" | "servings" | "steps">;
  date?: string; swaps?: SwapLifecycle;
  loadSelections?: (start: string, end: string) => Promise<AcceptedRecipeSelection[]>;
}) {
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<(Omit<Open, "note"> & { version: number; basis: string; cleared: boolean }) | null>(null);
  async function start() {
    const account = currentAccountOrNull(), day = date ?? localToday();
    setBusy(true);
    try {
      const selections = await loadSelections(day, day).catch(() => null);
      const checked = await swaps.recheck();
      if (account && !isCurrent(account)) return;
      const amounts = recipeViewAmounts(recipe, selections, day);
      setOpen({ title: recipe.name, lines: amounts.lines, steps: [...recipe.steps], version: checked?.version ?? -1,
        basis: amounts.basis === "selection" ? PLANNED_NOTE : ONE_SERVING_NOTE, cleared: checked?.cleared ?? false });
    } finally { setBusy(false); }
  }
  const live = open && open.version === swaps.version ? swaps.swaps : [];
  const cleared = open !== null && (open.cleared || (open.version !== -1 && open.version !== swaps.version));
  return <>
    <Button variant="secondary" status={busy ? "pending" : undefined} disabled={busy} onClick={() => void start()}>Cook</Button>
    {open && <CookMode title={open.title} lines={withSwaps(open.lines, live)} steps={open.steps}
      note={[open.basis, cleared ? SWAPS_CLEARED_NOTE : null].filter(Boolean).join(" ")} onExit={() => setOpen(null)} />}
  </>;
}

export const acceptedForSlot = (rows: readonly AcceptedRecipeSelection[] | null, date: string, slotId: string,
  mealId: string | undefined): AcceptedRecipeSelection | null =>
  rows?.find((r) => r.localDate === date && r.slotId === slotId && mealId === `recipe:${r.recipeRevisionId}`) ?? null;

export function pinnedSteps(selection: Pick<AcceptedRecipeSelection, "steps">): CookStep[] | null {
  const steps: unknown = selection.steps;
  if (!Array.isArray(steps) || steps.length === 0) return null;
  return steps.every((s) => typeof s === "object" && s !== null && Number.isFinite((s as CookStep).seq)
    && typeof (s as CookStep).text === "string")
    ? steps.map((s: CookStep) => ({ seq: s.seq, text: s.text })) : null;
}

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
