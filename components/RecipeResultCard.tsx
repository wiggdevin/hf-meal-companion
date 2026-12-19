"use client";

import { ChevronDown } from "lucide-react";
import Image from "next/image";
import { RecipeArt } from "@/components/jados/Recipe";
import { useCallback, useState, type ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import Button from "@/components/ui/Button";
import Fold from "@/components/ui/Fold";
import Thinking from "@/components/ui/Thinking";
import RuleMark from "@/components/ui/RuleMark";
import { useShownRecipeRuleMark } from "@/lib/recipes/recipe-freshness";
import type { RuleMark as RuleMarkValue } from "@/lib/types";
import RecipeDetails from "@/components/RecipeDetails";
import RecipeCostLine from "@/components/recipes-hub/RecipeCostLine";
import { ServingKcal } from "@/components/nutrition/RecipeNutrition";
import type { ServingMacros } from "@/lib/recipes/swap-contract";
import { MacroLine } from "@/components/nutrition/MacroText";
import PutInMeal, { type Placement } from "@/components/recipes-hub/PutInMeal";
import { useAvoidChanged } from "@/components/recipes-hub/useAvoidChanged";
import { spring } from "@/lib/design/motion";
import { RECIPE_MACROS, type RecipeCandidate } from "@/lib/recipe-catalog/types";
import { recipePhoto, servingFacts } from "@/lib/recipes-hub/hub";
import photoArt from "@/components/ui/MealPhoto.module.css";
import { displayMinutes } from "@/lib/recipes/preview-display";
import { MEAL_TITLE } from "@/lib/design/meal-type";

export type RecipeActions = {
  onFavorite?: (recipe: RecipeCandidate) => Promise<void> | void;
  onFit?: (recipe: RecipeCandidate) => Promise<void> | void;
  fitPanel?: (recipe: RecipeCandidate) => ReactNode;
};

const hasAllMacros = (map: RecipeCandidate["nutritionPerServing"]) =>
  RECIPE_MACROS.every((k) => { const v = map[k]; return v !== undefined && v.status !== "unknown" && v.value !== null; });

export const canFit = (recipe: RecipeCandidate): boolean =>
  recipe.publicationState === "published" && recipe.eligibility.status === "eligible"
  && recipe.ingredients.length > 0 && recipe.steps.length > 0 && recipe.source.rightsKind !== "link_only"
  && hasAllMacros(recipe.nutritionPerServing) && recipe.ingredients.every((i) => hasAllMacros(i.nutrition));

export function ServingLine({ recipe, className = "" }: { recipe: RecipeCandidate; className?: string }) {
  const facts = servingFacts(recipe);
  return <span className={`tabular-nums ${className}`}>
    <MacroLine only={["kcal", "protein"]} values={{ kcal: facts.kcal, protein: facts.protein, carbs: null, fat: null }} />
  </span>;
}

export function alertStatesMark(recipe: Pick<RecipeCandidate, "eligibility">, mark: RuleMarkValue | null | undefined): boolean {
  if (!mark || recipe.eligibility.status === "eligible") return false;
  return recipe.eligibility.reasons.some((r) => r.message.trim() !== "" && (mark.reason === r.message || mark.reason.endsWith(` ${r.message}`)));
}

export default function RecipeResultCard({ recipe, expanded, onExpandedChange, favorite = false, actions = {}, placement, nested = false }: {
  recipe: RecipeCandidate; expanded: boolean; onExpandedChange: (value: boolean) => void;
  favorite?: boolean; actions?: RecipeActions; placement?: Placement; nested?: boolean;
}) {
  const reduce = useReducedMotion();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [swapped, setSwapped] = useState<{ kcal: number | null } | null>(null);
  const onSwapsActive = useCallback((active: boolean, serving: ServingMacros) => setSwapped(active ? { kcal: serving.kcal } : null), []);
  const rulesChanged = useAvoidChanged(recipe);
  const ruleMark = useShownRecipeRuleMark(recipe);
  const complete = recipe.ingredients.length > 0 && recipe.steps.length > 0 && recipe.source.rightsKind !== "link_only";
  const plannable = !rulesChanged && canFit(recipe);
  const facts = servingFacts(recipe);
  const detailId = `recipe-detail-${recipe.revisionId}`;
  const hasActions = Boolean(placement || actions.onFavorite || actions.onFit);
  const fitPanel = actions.fitPanel?.(recipe) ?? null;
  const photoSrc = recipePhoto(recipe);

  async function run(label: string, action: RecipeActions[keyof RecipeActions]) {
    if (!action) return;
    setBusy(label); setError(null);
    try { await action(recipe); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "This action failed. Try again."); }
    finally { setBusy(null); }
  }

  return <article className={nested ? "w-full" : "shell w-full"} data-nested={nested || undefined}>
    <div className="overflow-hidden rounded-3xl border border-hairline bg-surface">
      <button type="button" aria-expanded={expanded} aria-controls={expanded ? detailId : undefined} onClick={() => onExpandedChange(!expanded)}
        className={`tap flex min-h-11 w-full rounded-[inherit] text-left focus-visible:-outline-offset-4! ${expanded ? "flex-col gap-3 p-4 pb-0" : "items-center gap-3 p-3"}`}>
        <motion.span layout={reduce ? false : "position"} transition={spring("smooth", reduce)}
          className={`block shrink-0 overflow-hidden rounded-2xl ${expanded ? "w-full" : "size-16"}`}>
          {expanded ? <RecipeArt name={recipe.name} photo={photoSrc} />
            : photoSrc ? <Image src={photoSrc} alt="" width={736} height={352} sizes="64px" className="size-full object-cover" />
              : <span aria-hidden="true" className={`block size-full ${photoArt.clip}`} />}
        </motion.span>
        <span className="flex min-w-0 flex-1 items-start gap-3">
          <span className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="flex items-start justify-between gap-3">
              <strong className={`block ${expanded ? MEAL_TITLE.hero : `line-clamp-2 ${MEAL_TITLE.standard}`}`}>{recipe.name}</strong>
              {expanded && <ServingKcal kcal={swapped ? swapped.kcal : facts.kcal} />}
            </span>
            {!expanded && <span className="flex flex-col gap-0.5 text-tiny">
              <ServingLine recipe={recipe} />
              <span className="text-muted">{recipe.cuisine ? `${recipe.cuisine} · ` : ""}{recipe.totalMinutes === null ? "Time unknown" : displayMinutes(recipe.totalMinutes)} · {recipe.servings} {recipe.servings === 1 ? "serving" : "servings"}</span>
              <RecipeCostLine cost={recipe.cost} protein={facts.protein} />
              <RuleMark variant="tag" mark={ruleMark} className="mt-0.5 self-start" />
            </span>}
          </span>
          <ChevronDown aria-hidden="true" strokeWidth={1.5}
            className={`size-5 shrink-0 text-muted transition-transform duration-300 motion-reduce:transition-none ${expanded ? "rotate-180" : ""}`} />
        </span>
      </button>
      {expanded && <div id={detailId} className="flex flex-col gap-3 p-4">
        {recipe.publicationState !== "published" && <p role="alert" className="m-0 rounded-2xl bg-red-wash px-3 py-2 text-caption text-red-ink">
          This recipe revision is {recipe.publicationState}. {recipe.withdrawalReason ?? "Choose another recipe for a new plan."}
        </p>}
        {recipe.eligibility.status !== "eligible" && <div role="alert" className={`rounded-2xl px-3 py-2 text-caption ${recipe.eligibility.status === "blocked" ? "bg-red-wash text-red-ink" : "bg-yellow-wash text-yellow-ink"}`}>
          <p className="m-0 font-medium">{recipe.eligibility.status === "blocked" ? "This recipe conflicts with your rules." : "This recipe needs a rule check."}</p>
          <ul className="m-0 list-disc pl-5">{recipe.eligibility.reasons.map((r, i) => <li key={`${r.code}-${i}`}>{r.ingredientSeq === undefined ? "" : `Ingredient ${r.ingredientSeq}: `}{r.message}</li>)}</ul>
        </div>}
        {!complete && <p className="m-0 text-caption text-graphite">{recipe.source.rightsKind === "link_only" ? "Full text is available at the source link only." : "Ingredients or method missing. Find a complete recipe before planning."}</p>}
        {recipe.cost && !swapped && <p className="m-0 text-tiny"><RecipeCostLine cost={recipe.cost} protein={facts.protein} /></p>}
        <RecipeDetails recipe={recipe} titled={false} date={placement?.initialDate} onSwapsActive={onSwapsActive}
          showRuleMark={!alertStatesMark(recipe, ruleMark)} actions={hasActions ? <div role="group" aria-label={`${recipe.name} actions`} className="flex flex-col gap-2">
            {placement && <PutInMeal recipe={recipe} disabled={!plannable} {...placement} />}
            {(actions.onFavorite || actions.onFit) && <div className="recipe-split flex flex-wrap gap-2">
              {actions.onFavorite && <Button aria-pressed={favorite} disabled={busy !== null} className="flex-auto" onClick={() => void run("favorite", actions.onFavorite)}>{favorite ? "Remove saved recipe" : "Save recipe"}</Button>}
              {actions.onFit && <Button disabled={!plannable || busy !== null} className="flex-auto" onClick={() => void run("fit", actions.onFit)}>Adjust portion</Button>}
            </div>}
            {(placement || actions.onFit) && !plannable && <p className="m-0 text-tiny text-muted">{rulesChanged ? "Your Avoid list changed. Search again before planning this recipe." : "A fit preview needs complete energy and macro values plus an eligible published recipe. Estimates remain approximate."}</p>}
            {busy === "fit" && <Thinking size="inline" label="Preparing preview…" />}
            <AnimatePresence initial={false}>{fitPanel && <Fold key="fit">{fitPanel}</Fold>}</AnimatePresence>
            {busy === "favorite" && <p role="status" className="m-0 text-caption text-graphite">Saving favorite…</p>}
            {error && <p role="alert" className="m-0 text-caption text-alert">{error}</p>}
          </div> : undefined} />
      </div>}
    </div>
  </article>;
}
