"use client";
import { useMemo, useState } from "react";
import Button from "@/components/ui/Button";
import { errMsg, HaveRecipesNotice, ShopCard, useHaveRecipes } from "@/components/shopping/shared";
import type { RecipeCatalogReader } from "@/lib/recipe-catalog-client";
import { localAvoidMark } from "@/lib/recipes/recipe-freshness";
import { haveCopy, haveKeys, rankByHave } from "@/lib/shopping/cook-from-have";
import type { PantryItem, ShoppingLine } from "@/lib/shopping/types";

/** Eligible recipes ranked by ingredients already in pantry or on list. */
export default function CookFromHave({ lines, pantry, today, active, onAddMissing, search }: {
  lines: readonly ShoppingLine[]; pantry: readonly PantryItem[]; today: string; active: boolean;
  onAddMissing: (names: string[]) => Promise<void>; search?: RecipeCatalogReader;
}) {
  const { recipes, checking, error, setError, retry } = useHaveRecipes(active, search);
  const [adding, setAdding] = useState<string | null>(null);
  const ranked = useMemo(() => recipes && !checking
    ? rankByHave(recipes.filter((r) => !localAvoidMark(r.ingredients)), haveKeys({ lines, pantry, today })).slice(0, 5)
    : [], [recipes, checking, lines, pantry, today]);
  async function add(id: string, names: string[]) {
    setAdding(id); setError(null);
    try { await onAddMissing(names); } catch (c) { setError(errMsg(c, "Those items did not save. Try again.")); }
    finally { setAdding(null); }
  }
  return <ShopCard label="Cook from what you have">
    <h2 className="m-0 text-title font-semibold">Cook from what you have</h2>
    {ranked.length > 0 && <ul className="m-0 flex list-none flex-col gap-3 p-0">{ranked.map((r) =>
      <li key={r.recipe.recipeId} className="flex flex-col gap-1">
        <span className="text-base font-medium">{r.recipe.name}</span>
        <span className="ground-muted text-sm">{haveCopy(r)}</span>
        {r.missing.length > 0 && <>
          <span className="text-sm">{r.missing.join(", ")}</span>
          <Button variant="secondary" size="sm" className="self-start" disabled={adding !== null}
            aria-label={`Add missing for ${r.recipe.name} to list`}
            onClick={() => void add(r.recipe.recipeId, r.missing)}>Add missing to list</Button>
        </>}
      </li>)}</ul>}
    <HaveRecipesNotice loading={recipes === null && !error} checking={checking} empty={recipes !== null && !checking && !ranked.length}
      emptyText="No recipes fit your rules yet." error={error} onRetry={recipes === null ? retry : undefined} />
  </ShopCard>;
}
