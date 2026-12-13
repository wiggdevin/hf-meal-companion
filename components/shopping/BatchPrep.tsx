"use client";

import { useEffect, useMemo, useState } from "react";
import Button from "@/components/ui/Button";
import Notice from "@/components/ui/Notice";
import { searchCatalogRecipes, type RecipeCatalogReader } from "@/lib/recipe-catalog-client";
import type { RecipeCandidate } from "@/lib/recipe-catalog/types";
import { localAvoidMark, recipesJudgedNow, useRecipeReader } from "@/lib/recipes/recipe-freshness";
import { displayMinutes } from "@/lib/recipes/preview-display";
import { BATCH_EMPTY_COPY, BATCH_STORAGE_COPY, batchMissing, batchSets } from "@/lib/shopping/batch-prep";
import { haveKeys } from "@/lib/shopping/cook-from-have";
import type { PantryItem, ShoppingLine } from "@/lib/shopping/types";

/**
 * R8 on Plan (spec D12): up to three sets of 2–3 eligible recipes that share perishables, from one
 * limit-64 read, with a prep order and the storage words. Reads only once `active`; while a rule
 * change is being re-read, or while the shown answer was judged under other rules than the phone's
 * now (its re-read is scheduled), nothing is shown and nothing can be added.
 */
export default function BatchPrep({ lines, pantry, today, active, onAddMissing, search = searchCatalogRecipes }: {
  lines: readonly ShoppingLine[]; pantry: readonly PantryItem[]; today: string; active: boolean;
  onAddMissing: (names: string[]) => Promise<void>; search?: RecipeCatalogReader;
}) {
  const [recipes, setRecipes] = useState<RecipeCandidate[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState<number | null>(null);
  const [attempt, setAttempt] = useState(0);
  const { reader, stale } = useRecipeReader<RecipeCandidate[]>({
    apply: (value) => { setRecipes(value); setError(null); },
    judged: recipesJudgedNow,
  });
  const load = active && recipes === null;
  useEffect(() => {
    if (!load) return;
    void reader.read((signal) => search({ query: "", limit: 64 }, signal).then((body) => body.recipes))
      .then((outcome) => { if (outcome.status === "failed") setError(outcome.error instanceof Error
        ? outcome.error.message : "Recipes could not load."); });
  }, [load, search, attempt, reader]);
  const checking = recipes !== null && (stale || !recipesJudgedNow(recipes));
  const sets = useMemo(() => recipes && !checking
    ? batchSets(recipes.filter((recipe) => !localAvoidMark(recipe.ingredients))) : [], [recipes, checking]);
  const have = useMemo(() => sets.length > 0 ? haveKeys({ lines, pantry, today }) : null, [sets, lines, pantry, today]);
  async function addMissing(index: number, names: string[]) {
    setAdding(index); setError(null);
    try { await onAddMissing(names); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Those items did not save. Try again."); }
    finally { setAdding(null); }
  }
  return <section className="shell" aria-label="Batch prep"><div className="surface flex flex-col gap-3 p-4">
    <h2 className="m-0 text-title font-semibold">Batch prep</h2>
    {recipes === null && !error && <p role="status" className="ground-muted m-0 text-sm">Loading recipes…</p>}
    {checking && <p role="status" className="ground-muted m-0 text-sm">
      Checking against your updated food rules…</p>}
    {recipes !== null && !checking && sets.length === 0 && <p className="ground-muted m-0 text-sm">{BATCH_EMPTY_COPY}</p>}
    {sets.length > 0 && <>
      <ul className="m-0 flex list-none flex-col gap-4 p-0">{sets.map((set, index) => {
        const missing = have ? batchMissing(set, have) : [];
        const names = set.recipes.map((recipe) => recipe.name).join(" + ");
        return <li key={set.recipes.map((recipe) => recipe.recipeId).join(":")} aria-label={names} className="flex flex-col gap-1">
          <span className="text-base font-medium">{names}</span>
          <span className="ground-muted text-sm">Shared: {set.shared.join(", ")}</span>
          <ol aria-label="Prep order" className="m-0 flex flex-col gap-0.5 pl-5 text-sm">{set.prepOrder.map((step) =>
            <li key={step.recipe.recipeId}>{step.recipe.name} · {step.activeMinutes === null
              ? "time not given" : `${displayMinutes(step.activeMinutes)} active`}</li>)}</ol>
          {missing.length > 0 && <Button variant="secondary" size="sm" className="self-start"
            disabled={adding !== null} status={adding === index ? "pending" : undefined}
            aria-label={`Add missing for ${names} to list`}
            onClick={() => void addMissing(index, missing)}>Add missing to list</Button>}
        </li>;
      })}</ul>
      <p className="ground-muted m-0 text-sm">{BATCH_STORAGE_COPY}</p>
    </>}
    {error && <Notice tone="error" title={error} action={recipes === null
      ? { label: "Retry", onClick: () => { setError(null); setAttempt((n) => n + 1); } } : undefined} />}
  </div></section>;
}
