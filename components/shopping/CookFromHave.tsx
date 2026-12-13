"use client";

import { useEffect, useMemo, useState } from "react";
import Button from "@/components/ui/Button";
import Notice from "@/components/ui/Notice";
import { searchCatalogRecipes, type RecipeCatalogReader } from "@/lib/recipe-catalog-client";
import { localAvoidMark, recipesJudgedNow, useRecipeReader } from "@/lib/recipes/recipe-freshness";
import { haveCopy, haveKeys, rankByHave } from "@/lib/shopping/cook-from-have";
import type { RecipeCandidate } from "@/lib/recipe-catalog/types";
import type { PantryItem, ShoppingLine } from "@/lib/shopping/types";

const SHOWN = 5;

/**
 * R2 on Plan: eligible recipes ranked by how many required ingredients are in the pantry or on
 * the list (one limit-64 read, ranked here). Reads only once `active` (the Plan panel is open).
 * The shared recipe reader re-reads after a rule change (a sync that moved the rules, an Avoid);
 * until that answer lands nothing is shown and nothing can be added (Sol 1b BLOCK).
 */
export default function CookFromHave({ lines, pantry, today, active, onAddMissing, search = searchCatalogRecipes }: {
  lines: readonly ShoppingLine[]; pantry: readonly PantryItem[]; today: string; active: boolean;
  onAddMissing: (names: string[]) => Promise<void>; search?: RecipeCatalogReader;
}) {
  const [recipes, setRecipes] = useState<RecipeCandidate[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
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
  const ranked = useMemo(() => recipes && !checking
    ? rankByHave(recipes.filter((recipe) => !localAvoidMark(recipe.ingredients)), haveKeys({ lines, pantry, today })).slice(0, SHOWN) : [],
  [recipes, checking, lines, pantry, today]);
  async function addMissing(recipeId: string, names: string[]) {
    setAdding(recipeId); setError(null);
    try { await onAddMissing(names); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Those items did not save. Try again."); }
    finally { setAdding(null); }
  }
  return <section className="shell" aria-label="Cook from what you have"><div className="surface flex flex-col gap-3 p-4">
    <h2 className="m-0 text-title font-semibold">Cook from what you have</h2>
    {recipes === null && !error && <p role="status" className="ground-muted m-0 text-sm">Loading recipes…</p>}
    {checking && <p role="status" className="ground-muted m-0 text-sm">
      Checking against your updated food rules…</p>}
    {recipes !== null && !checking && ranked.length === 0 && <p className="ground-muted m-0 text-sm">No recipes fit your rules yet.</p>}
    {ranked.length > 0 && <ul className="m-0 flex list-none flex-col gap-3 p-0">{ranked.map((row) =>
      <li key={row.recipe.recipeId} className="flex flex-col gap-1">
        <span className="text-base font-medium">{row.recipe.name}</span>
        <span className="ground-muted text-sm">{haveCopy(row)}</span>
        {row.missing.length > 0 && <span className="text-sm">{row.missing.join(", ")}</span>}
        {row.missing.length > 0 && <Button variant="secondary" size="sm" className="self-start"
          disabled={adding !== null} aria-label={`Add missing for ${row.recipe.name} to list`}
          onClick={() => void addMissing(row.recipe.recipeId, row.missing)}>Add missing to list</Button>}
      </li>)}</ul>}
    {error && <Notice tone="error" title={error} action={recipes === null
      ? { label: "Retry", onClick: () => { setError(null); setAttempt((n) => n + 1); } } : undefined} />}
  </div></section>;
}
