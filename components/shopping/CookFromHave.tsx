"use client";

import { useEffect, useMemo, useState } from "react";
import Button from "@/components/ui/Button";
import Notice from "@/components/ui/Notice";
import { searchCatalogRecipes, type RecipeCatalogReader } from "@/lib/recipe-catalog-client";
import { haveCopy, haveKeys, rankByHave } from "@/lib/shopping/cook-from-have";
import type { RecipeCandidate } from "@/lib/recipe-catalog/types";
import type { PantryItem, ShoppingLine } from "@/lib/shopping/types";

const SHOWN = 5;

/**
 * R2 on Plan: eligible recipes ranked by how many required ingredients are in the pantry or on
 * the list (one limit-64 read, ranked here). Reads only once `active` (the Plan panel is open).
 */
export default function CookFromHave({ lines, pantry, today, active, onAddMissing, search = searchCatalogRecipes }: {
  lines: readonly ShoppingLine[]; pantry: readonly PantryItem[]; today: string; active: boolean;
  onAddMissing: (names: string[]) => Promise<void>; search?: RecipeCatalogReader;
}) {
  const [recipes, setRecipes] = useState<RecipeCandidate[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const load = active && recipes === null;
  useEffect(() => {
    if (!load) return;
    const controller = new AbortController();
    search({ query: "", limit: 64 }, controller.signal)
      .then((body) => { setRecipes(body.recipes); setError(null); })
      .catch((cause) => { if (!controller.signal.aborted)
        setError(cause instanceof Error ? cause.message : "Recipes could not load."); });
    return () => controller.abort();
  }, [load, search, attempt]);
  const ranked = useMemo(() => recipes
    ? rankByHave(recipes, haveKeys({ lines, pantry, today })).slice(0, SHOWN) : [], [recipes, lines, pantry, today]);
  async function addMissing(recipeId: string, names: string[]) {
    setAdding(recipeId); setError(null);
    try { await onAddMissing(names); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Those items did not save. Try again."); }
    finally { setAdding(null); }
  }
  return <section className="shell" aria-label="Cook from what you have"><div className="surface flex flex-col gap-3 p-4">
    <h2 className="m-0 text-title font-semibold">Cook from what you have</h2>
    {recipes === null && !error && <p role="status" className="ground-muted m-0 text-sm">Loading recipes…</p>}
    {recipes !== null && ranked.length === 0 && <p className="ground-muted m-0 text-sm">No recipes fit your rules yet.</p>}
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
