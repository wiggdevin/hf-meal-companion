"use client";

import { Star } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { AnimatePresence, MotionConfig } from "motion/react";
import RecipeSheet from "@/components/RecipeSheet";
import RecipeHub from "@/components/recipes-hub/RecipeHub";
import Disclosure from "@/components/ui/Disclosure";
import RecipeDiscovery from "@/components/RecipeDiscovery";
import { MacroFigure } from "@/components/nutrition/MacroText";
import { listRecipes, recipeServingNutrition, type RecipeRow } from "@/lib/recipes-client";
import { servingBound } from "@/lib/nutrition-display";
import { listFavorites, toggleFavorite } from "@/lib/favorites-client";
import type { RecipeAccess } from "@/lib/recipe-access-client";
import { currentAccountOrNull, isCurrent, onAccountGone, onAccountReady } from "@/lib/device/account";
import { SYNCED_EVENT } from "@/lib/sync/client";
import Notice from "@/components/ui/Notice";
import { RECIPES_AND_SHOPPING_COMING_SOON } from "@/lib/recipe-pilot-copy";

const loadForAccount = async (work: (h: NonNullable<ReturnType<typeof currentAccountOrNull>>) => Promise<void>) => {
  const h = currentAccountOrNull();
  if (!h) return;
  try { await work(h); } catch { /* Reloaded on account ready. */ }
};

export default function RecipesSection({ recipeAccess = { enabled: false, loading: false } }: {
  recipeAccess?: Pick<RecipeAccess, "enabled" | "loading"> & Partial<Pick<RecipeAccess, "unavailable" | "retry">>;
}) {
  const [recipes, setRecipes] = useState<RecipeRow[]>([]);
  const [open, setOpen] = useState<RecipeRow | null>(null);
  const [cardOpen, setCardOpen] = useState(false);
  const [hubMounted, setHubMounted] = useState(false);
  const [favoriteIds, setFavoriteIds] = useState<Set<string>>(new Set());
  const [starError, setStarError] = useState<string | null>(null);
  const [revealDiscovery, setRevealDiscovery] = useState(0);

  const refresh = useCallback(() => loadForAccount(async (h) => { const rows = await listRecipes(); if (isCurrent(h)) setRecipes(rows); }), []);
  const refreshFavorites = useCallback(() => loadForAccount(async (h) => {
    const rows = await listFavorites();
    if (isCurrent(h)) setFavoriteIds(new Set(rows.filter((r) => r.kind === "recipe").map((r) => r.id)));
  }), []);
  async function toggleRecipeStar(recipe: RecipeRow) {
    const h = currentAccountOrNull();
    if (!h) return;
    setStarError(null);
    try { await toggleFavorite("recipe", recipe.id, undefined, { name: recipe.name }); if (isCurrent(h)) await refreshFavorites(); }
    catch { if (isCurrent(h)) setStarError("Could not change this favorite. Try again."); }
  }

  useEffect(() => {
    const reveal = (discovery: boolean) => { setCardOpen(true); setHubMounted(true); if (discovery) setRevealDiscovery((c) => c + 1); };
    const fromHash = () => { const h = window.location.hash; if (h === "#recipes" || h === "#discover-recipes") reveal(h === "#discover-recipes"); };
    const fromFav = () => reveal(true);
    fromHash();
    window.addEventListener("hashchange", fromHash);
    window.addEventListener("catalog-recipe-open", fromFav);
    return () => { window.removeEventListener("hashchange", fromHash); window.removeEventListener("catalog-recipe-open", fromFav); };
  }, []);
  useEffect(() => {
    if (!revealDiscovery) return;
    const frame = requestAnimationFrame(() => document.getElementById("discover-recipes")?.scrollIntoView({ block: "start" }));
    return () => cancelAnimationFrame(frame);
  }, [revealDiscovery]);
  useEffect(() => {
    const load = () => { void refresh(); void refreshFavorites(); };
    load();
    const offGone = onAccountGone(() => { setRecipes([]); setFavoriteIds(new Set()); setOpen(null); setCardOpen(false); setHubMounted(false); setStarError(null); });
    const offReady = onAccountReady(load);
    window.addEventListener(SYNCED_EVENT, load);
    return () => { offGone(); offReady(); window.removeEventListener(SYNCED_EVENT, load); };
  }, [refresh, refreshFavorites]);

  return (
    <MotionConfig reducedMotion="user">
      <section id="recipes" className="flex flex-col gap-3">
        {starError && <Notice tone="error" title={starError} />}
        <Disclosure title="Recipes" heading={2} open={cardOpen} onOpenChange={(next) => { setCardOpen(next); if (next) setHubMounted(true); }}
          aside={`${recipes.length} ${recipes.length === 1 ? "recipe" : "recipes"}`}>
          <div className="flex flex-col gap-4 pt-1">
            {hubMounted && <RecipeHub embedded access={recipeAccess} onClose={() => setCardOpen(false)} onSaved={() => { void refresh(); }} />}
            {recipeAccess.enabled ? <RecipeDiscovery /> : recipeAccess.unavailable
              ? <Notice tone="attention" title="Recipe access could not be checked. Try again." action={recipeAccess.retry ? { label: "Retry", onClick: recipeAccess.retry } : undefined} />
              : recipeAccess.loading ? <p className="m-0 text-caption text-muted" role="status">Checking recipe access…</p>
                : <Notice tone="neutral" title={RECIPES_AND_SHOPPING_COMING_SOON} />}
            {recipes.length === 0 ? (
              <Notice tone="neutral" title="Nothing saved yet. A recipe is a tray you make often — save it once, log a serving after." />
            ) : (
              <ul className="m-0 flex list-none flex-col p-0" aria-label="Saved recipes">
                {recipes.map((recipe, index) => {
                  const favorited = favoriteIds.has(recipe.id);
                  const serving = recipeServingNutrition(recipe);
                  return (
                    <li key={recipe.id} className={`flex items-center gap-2 py-3 ${index === 0 ? "" : "border-t border-hairline"}`}>
                      <button type="button" onClick={() => setOpen(recipe)} className="tap flex min-w-0 flex-1 flex-col gap-1 text-left">
                        <span className="text-body font-medium text-charcoal">{recipe.name.trim() || "Untitled recipe"}</span>
                        <span className="text-tiny font-normal text-graphite">
                          {recipe.servings} {recipe.servings === 1 ? "serving" : "servings"}
                          {serving.kcal !== null && serving.kcal > 0 && <>{" · "}<MacroFigure macro="kcal" value={serving.kcal} bound={servingBound(serving.nutritionComplete)} /> a serving</>}
                        </span>
                      </button>
                      <button type="button" onClick={() => void toggleRecipeStar(recipe)} aria-pressed={favorited}
                        aria-label={favorited ? `Remove ${recipe.name} from favorites` : `Favorite ${recipe.name}`}
                        className={`tap flex min-h-11 min-w-11 shrink-0 items-center justify-center ${favorited ? "text-primary" : "text-icon"}`}>
                        <Star size={22} strokeWidth={1.5} fill={favorited ? "currentColor" : "none"} aria-hidden="true" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </Disclosure>
      </section>
      <AnimatePresence>
        {open && <RecipeSheet key="recipe-sheet" recipe={open} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); void refresh(); }} onDeleted={() => { setOpen(null); void refresh(); }} />}
      </AnimatePresence>
    </MotionConfig>
  );
}
