"use client";

import { useRef, useState } from "react";
import CatalogSearch from "@/components/CatalogSearch";
import RecipeDraftList from "@/components/RecipeDraftList";
import RecipeFoodSearch from "@/components/RecipeFoodSearch";
import Sheet from "@/components/Sheet";
import Stepper from "@/components/Stepper";
import Button from "@/components/ui/Button";
import Notice from "@/components/ui/Notice";
import { currentAccountOrNull, isCurrent } from "@/lib/device/account";
import { deleteRecipe, type RecipeRow } from "@/lib/recipes-client";
import { useRecipeSheet } from "@/lib/recipes/use-recipe-sheet";

export const saveCopy = (recipe?: Pick<RecipeRow, "rev">): string | undefined =>
  recipe ? "Saving keeps your earlier logs as they were." : undefined;

export default function RecipeSheet({ recipe, onClose, onSaved, onDeleted }: {
  recipe?: RecipeRow; onClose: () => void; onSaved: (result: { recipeId: string; rev: number }) => void; onDeleted?: () => void;
}) {
  const openingAccount = useRef(currentAccountOrNull());
  const stillOpen = () => openingAccount.current !== null && isCurrent(openingAccount.current);
  const sheet = useRecipeSheet({ recipe, onSaved: (result) => { if (stillOpen()) onSaved(result); } });
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [picking, setPicking] = useState(() => !recipe);

  function remove() {
    if (!recipe || !onDeleted) return;
    if (!stillOpen()) { setDeleteError("Account changed. Reopen this recipe."); return; }
    setDeleting(true); setDeleteError(null);
    void deleteRecipe(recipe).then(() => { if (stillOpen()) onDeleted(); }, (cause: unknown) => {
      if (stillOpen()) setDeleteError(cause instanceof Error ? cause.message : "Could not remove recipe.");
    }).finally(() => setDeleting(false));
  }

  return (
    <Sheet title={recipe ? "Edit recipe" : "New recipe"} subtitle={saveCopy(recipe)} onClose={onClose}
      footer={<div className="flex flex-col gap-2">
        <Button variant="primary" size="lg" block disabled={!sheet.canSave} status={sheet.saving ? "pending" : undefined}
          onClick={() => { if (!stillOpen()) { setDeleteError("Account changed. Reopen this recipe."); return; } void sheet.save(); }}>
          Save recipe
        </Button>
        {recipe && onDeleted && (confirmDelete ? <div className="flex items-center gap-2">
          <Button variant="tertiary" className="flex-1" disabled={deleting} onClick={() => setConfirmDelete(false)}>Cancel</Button>
          <Button variant="danger" className="flex-1" data-armed="true" status={deleting ? "pending" : undefined} onClick={remove}>Confirm remove</Button>
        </div> : <Button variant="danger" block onClick={() => setConfirmDelete(true)}>Remove recipe</Button>)}
        {deleteError && <Notice tone="error" title={deleteError} />}
      </div>}>
      <div className="flex flex-col gap-4">
        <label className="flex flex-col gap-1.5">
          <span className="pl-1.5 text-tiny font-normal text-graphite">Recipe name</span>
          <input value={sheet.name} onChange={(e) => sheet.setName(e.target.value)} aria-label="Recipe name" placeholder="Rice and chicken tray"
            className="well h-12 px-4 text-body-sm font-normal text-charcoal outline-none placeholder:text-muted" />
        </label>
        <Stepper label="Servings" value={sheet.servings} step={1} onChange={(n) => sheet.setServings(Math.max(1, n))} />
        <Stepper label="Cooked weight" value={sheet.yieldGrams ?? 0} step={50} unit="g"
          helperText="Optional — only needed to turn “I ate 150 g” into a serving fraction."
          onChange={(n) => sheet.setYieldGrams(n <= 0 ? null : n)} />
        <RecipeDraftList items={sheet.items} totalGrams={sheet.totalGrams} servings={sheet.servings}
          yieldGrams={sheet.yieldGrams} strip={sheet.strip} stripError={sheet.stripError}
          onGrams={sheet.setGrams} onRemove={sheet.remove} onAddIngredient={() => setPicking(true)} />
        {picking ? <div className="flex flex-col gap-2">
          {sheet.useCatalog ? <CatalogSearch mine={{}} onPick={sheet.pickCatalog} />
            : <RecipeFoodSearch query={sheet.query} mine={{}} onQuery={sheet.setQuery} onPick={(hit) => sheet.pickBundled(hit.id)} />}
          {sheet.notice && <p className="px-1.5 py-2 text-tiny text-alert" role="status">{sheet.notice}</p>}
        </div> : sheet.notice && <Notice tone="attention" title={sheet.notice} />}
      </div>
    </Sheet>
  );
}
