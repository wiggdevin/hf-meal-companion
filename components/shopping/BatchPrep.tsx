"use client";
import { useMemo, useState } from "react";
import Button from "@/components/ui/Button";
import { errMsg, HaveRecipesNotice, ShopCard, useHaveRecipes } from "@/components/shopping/shared";
import type { RecipeCatalogReader } from "@/lib/recipe-catalog-client";
import { displayMinutes } from "@/lib/recipes/preview-display";
import { localAvoidMark } from "@/lib/recipes/recipe-freshness";
import { BATCH_EMPTY_COPY, BATCH_STORAGE_COPY, batchMissing, batchSets } from "@/lib/shopping/batch-prep";
import { haveKeys } from "@/lib/shopping/cook-from-have";
import type { PantryItem, ShoppingLine } from "@/lib/shopping/types";

/** Batch prep sets sharing perishables, gated on current food rules. */
export default function BatchPrep({ lines, pantry, today, active, onAddMissing, search }: {
  lines: readonly ShoppingLine[]; pantry: readonly PantryItem[]; today: string; active: boolean;
  onAddMissing: (names: string[]) => Promise<void>; search?: RecipeCatalogReader;
}) {
  const { recipes, checking, error, setError, retry } = useHaveRecipes(active, search);
  const [adding, setAdding] = useState<number | null>(null);
  const sets = useMemo(() => recipes && !checking
    ? batchSets(recipes.filter((r) => !localAvoidMark(r.ingredients))) : [], [recipes, checking]);
  const have = useMemo(() => sets.length ? haveKeys({ lines, pantry, today }) : null, [sets, lines, pantry, today]);
  async function add(index: number, names: string[]) {
    setAdding(index); setError(null);
    try { await onAddMissing(names); } catch (c) { setError(errMsg(c, "Those items did not save. Try again.")); }
    finally { setAdding(null); }
  }
  return <ShopCard label="Batch prep">
    <h2 className="m-0 text-title font-semibold">Batch prep</h2>
    {sets.length > 0 && <>
      <ul className="m-0 flex list-none flex-col gap-4 p-0">{sets.map((set, i) => {
        const missing = have ? batchMissing(set, have) : [];
        const names = set.recipes.map((r) => r.name).join(" + ");
        return <li key={set.recipes.map((r) => r.recipeId).join(":")} aria-label={names} className="flex flex-col gap-1">
          <span className="text-base font-medium">{names}</span>
          <span className="ground-muted text-sm">Shared: {set.shared.join(", ")}</span>
          <ol aria-label="Prep order" className="m-0 flex flex-col gap-0.5 pl-5 text-sm">{set.prepOrder.map((s) => (
            <li key={s.recipe.recipeId}>{s.recipe.name} ·{" "}
              {s.activeMinutes === null ? "time not given" : `${displayMinutes(s.activeMinutes)} active`}</li>))}</ol>
          {missing.length > 0 && <Button variant="secondary" size="sm" className="self-start" disabled={adding !== null}
            status={adding === i ? "pending" : undefined} aria-label={`Add missing for ${names} to list`}
            onClick={() => void add(i, missing)}>Add missing to list</Button>}
        </li>;
      })}</ul>
      <p className="ground-muted m-0 text-sm">{BATCH_STORAGE_COPY}</p>
    </>}
    <HaveRecipesNotice loading={recipes === null && !error} checking={checking} empty={recipes !== null && !checking && !sets.length}
      emptyText={BATCH_EMPTY_COPY} error={error} onRetry={recipes === null ? retry : undefined} />
  </ShopCard>;
}
