"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { canFit } from "@/components/RecipeResultCard";
import { PutInMealPicker } from "@/components/recipes-hub/PutInMeal";
import RecipeCostLine from "@/components/recipes-hub/RecipeCostLine";
import { errMsg } from "@/components/shopping/shared";
import Button from "@/components/ui/Button";
import Disclosure from "@/components/ui/Disclosure";
import Notice from "@/components/ui/Notice";
import Tag from "@/components/ui/Tag";
import { isCurrent, type AccountHandle } from "@/lib/device/account";
import { searchCatalogRecipes, type RecipeCatalogReader, type RecipeSearchResponse } from "@/lib/recipe-catalog-client";
import type { RecipeCandidate } from "@/lib/recipe-catalog/types";
import { QUICK_RECIPE_MINUTES } from "@/lib/recipes-hub/quick-rotation";
import { avoidedLine } from "@/lib/recipes/local-avoid";
import {
  phoneAvoids, phoneRulesKey, recipesJudgedNow, shownRecipeRuleMark, useRecipeReader, useRecipeRuleInputs,
} from "@/lib/recipes/recipe-freshness";
import { MAX_RECIPE_IDEAS, simpleCatalogIdeas, simpleMealIdeas, type SimpleRecipeIdea } from "@/lib/shopping/recipe-ideas";
import type { PlannedPart } from "@/lib/shopping/week/foods";

export type SimpleRecipeIdeasProps = {
  account: AccountHandle;
  today: string;
  listed: readonly string[];
  onAddItems: (names: string[]) => Promise<void>;
  /** Called right after ingredients are added so /shop can focus the actionable checklist in one tap. */
  onItemsAdded?: () => void;
  /** Called when a catalog recipe idea is placed into a meal slot (replacing that meal and triggering week-list sync). */
  onMealPlanned?: (recipeName: string) => void;
  /** Cleared planned meal parts already read for this account, used only when catalog returns no quick matches. */
  fallbackParts?: readonly PlannedPart[];
  /** Optional reader override for tests. */
  search?: RecipeCatalogReader;
};

const CATALOG_FETCH_LIMIT = 12;

function canPlanIdea(recipe: RecipeCandidate | undefined): recipe is RecipeCandidate {
  return Boolean(
    recipe
      && Array.isArray(recipe.steps)
      && Array.isArray(recipe.ingredients)
      && recipe.source
      && recipe.nutritionPerServing
      && recipe.ingredients.every((i) => Boolean(i.nutrition))
      && canFit(recipe),
  );
}

function IdeasBody({
  account, today, listed, onAddItems, onItemsAdded, onMealPlanned, fallbackParts = [], search = searchCatalogRecipes,
}: SimpleRecipeIdeasProps) {
  useRecipeRuleInputs();
  const [recipes, setRecipes] = useState<RecipeCandidate[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [planning, setPlanning] = useState<{ id: string; rulesKey: string; recipes: RecipeCandidate[] | null } | null>(null);
  const [addedIds, setAddedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [error, setError] = useState<string | null>(null);
  const triggersRef = useRef<Map<string, HTMLButtonElement>>(new Map());
  const pickerRef = useRef<HTMLDivElement>(null);
  const restoreFocusId = useRef<string | null>(null);
  const { reader, stale } = useRecipeReader<RecipeSearchResponse>({
    apply: (res) => { setRecipes(res.recipes); setFailed(false); },
    judged: (res) => recipesJudgedNow(res.recipes),
  });

  const load = useCallback(() => {
    void reader.read((sig) => (isCurrent(account)
      ? search({ query: "", limit: CATALOG_FETCH_LIMIT, maxMinutes: QUICK_RECIPE_MINUTES }, sig)
      : Promise.reject(new Error("Account changed."))))
      .then((outcome) => {
        if (outcome.status === "failed" && isCurrent(account)) setFailed(true);
      });
  }, [account, reader, search]);

  const retry = () => {
    setFailed(false);
    load();
  };

  useEffect(() => {
    load();
    return () => reader.clear();
  }, [load, reader]);

  const phoneKey = phoneRulesKey();
  const activePlanId = !stale && planning && planning.rulesKey === phoneKey && planning.recipes === recipes ? planning.id : null;
  useEffect(() => {
    if (activePlanId) {
      pickerRef.current?.querySelector<HTMLElement>("section")?.focus({ preventScroll: true });
    } else if (restoreFocusId.current) {
      const id = restoreFocusId.current;
      restoreFocusId.current = null;
      triggersRef.current.get(id)?.focus({ preventScroll: true });
    }
  }, [activePlanId]);

  const avoids = phoneAvoids();
  const catalogIdeas = recipes
    ? simpleCatalogIdeas(
      recipes,
      today,
      (r) => !stale && r.ruleMarkRulesKey === phoneKey && shownRecipeRuleMark(r, stale, phoneKey) === null,
      avoids,
      listed,
      MAX_RECIPE_IDEAS,
    )
    : [];
  const ideas: SimpleRecipeIdea[] = catalogIdeas.length > 0
    ? catalogIdeas
    : (!stale && (recipes !== null || failed) && fallbackParts.length > 0
      ? simpleMealIdeas(fallbackParts, avoids, listed, MAX_RECIPE_IDEAS)
      : []);

  async function addIdea(idea: SimpleRecipeIdea) {
    if (busyId || stale || !isCurrent(account)) return;
    const currentAvoids = phoneAvoids();
    const safeToAdd = idea.missing.filter((name) => avoidedLine([{ name }], currentAvoids) === undefined);
    if (!safeToAdd.length) return;
    setBusyId(idea.id);
    setError(null);
    try {
      await onAddItems(safeToAdd);
      if (isCurrent(account)) {
        setAddedIds((cur) => new Set(cur).add(idea.id));
        onItemsAdded?.();
      }
    } catch (cause) {
      if (isCurrent(account)) setError(errMsg(cause, "Could not add ingredients. Try again."));
    } finally {
      if (isCurrent(account)) setBusyId(null);
    }
  }

  return <div className="flex flex-col gap-3">
    {error && <Notice tone="error" title={error} />}
    {recipes === null && !failed && (
      <p role="status" className="m-0 text-caption text-muted">Finding safe recipe ideas…</p>
    )}
    {failed && ideas.length === 0 && (
      <div className="flex flex-col items-start gap-2">
        <p role="status" className="m-0 text-caption text-graphite">Couldn’t load quick recipes right now.</p>
        <Button size="sm" onClick={retry}>Try again</Button>
      </div>
    )}
    {recipes !== null && ideas.length === 0 && (
      <p role="status" className="m-0 text-caption text-muted">
        {stale ? "Checking your food rules…" : "No quick recipes fit your current food rules yet."}
      </p>
    )}
    {ideas.length > 0 && (
      <ul className="m-0 flex list-none flex-col gap-2 p-0" aria-label="Simple recipe ideas">
        {ideas.map((idea) => {
          const allListed = idea.missing.length === 0;
          const added = addedIds.has(idea.id);
          const status = busyId === idea.id ? "pending" : added ? "success" : "idle";
          const plannable = !stale && canPlanIdea(idea.recipe);
          const picking = plannable && activePlanId === idea.id;
          const buttonLabel = allListed
            ? "All on your list"
            : idea.missing.length === idea.ingredients.length
              ? "Add to list"
              : `Add ${idea.missing.length} missing to list`;
          return (
            <li key={idea.id} className="flex flex-col gap-2 rounded-2xl bg-fog p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0 flex-1 text-body font-medium text-charcoal">{idea.name}</span>
                {idea.minutes !== null && <Tag size="sm">{idea.minutes} min</Tag>}
              </div>
              <p className="m-0 text-caption text-muted">{idea.ingredients.join(", ")}</p>
              {idea.recipe?.cost && (
                <p className="m-0 text-tiny">
                  <RecipeCostLine
                    cost={idea.recipe.cost}
                    protein={idea.recipe.nutritionPerServing?.protein?.value ?? null}
                  />
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant={allListed ? "tertiary" : "secondary"}
                  status={allListed ? undefined : status}
                  confirmLabel="Added"
                  disabled={allListed || stale || busyId !== null}
                  aria-label={`${buttonLabel} for ${idea.name}`}
                  onClick={() => void addIdea(idea)}
                >
                  {buttonLabel}
                </Button>
                {plannable && (
                  <Button
                    ref={(el) => {
                      if (el) triggersRef.current.set(idea.id, el);
                      else triggersRef.current.delete(idea.id);
                    }}
                    size="sm"
                    variant="tertiary"
                    aria-expanded={picking}
                    aria-label={`Put ${idea.name} in a meal`}
                    disabled={busyId !== null}
                    onClick={() => setPlanning((cur) => {
                      if (cur?.id === idea.id && cur.rulesKey === phoneKey && cur.recipes === recipes) {
                        restoreFocusId.current = idea.id;
                        return null;
                      }
                      return { id: idea.id, rulesKey: phoneKey, recipes };
                    })}
                  >
                    {picking ? "Hide meal picker" : "Put in a meal"}
                  </Button>
                )}
              </div>
              {picking && idea.recipe && (
                <div ref={pickerRef} className="min-w-0">
                  <PutInMealPicker
                    recipe={idea.recipe}
                    initialDate={today}
                    onClose={() => {
                      restoreFocusId.current = idea.id;
                      setPlanning(null);
                    }}
                    onPlanned={() => onMealPlanned?.(idea.name)}
                  />
                </div>
              )}
            </li>
          );
        })}
      </ul>
    )}
    <Link href="/foods#recipes" className="tap inline-flex min-h-11 items-center self-start text-caption font-medium text-link underline underline-offset-2">
      Browse all recipes
    </Link>
  </div>;
}

/** At most 3 simple, rule-cleared recipe ideas with one-tap add to the active shopping list. */
export default function SimpleRecipeIdeas(props: SimpleRecipeIdeasProps) {
  return (
    <section aria-label="Recipe ideas" className="min-w-0 w-full rounded-2xl border border-hairline bg-surface px-4 py-1 text-charcoal">
      <Disclosure title="Simple recipe ideas" aside="Up to 3 ideas" variant="row" size="md" keepMounted={false}>
        <IdeasBody {...props} />
      </Disclosure>
    </section>
  );
}
