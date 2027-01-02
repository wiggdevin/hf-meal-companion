"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import RecipeDetails from "@/components/RecipeDetails";
import RecipePlanFlow from "@/components/RecipePlanFlow";
import { canFit } from "@/components/RecipeResultCard";
import PutInMeal from "@/components/recipes-hub/PutInMeal";
import RecipeCostLine from "@/components/recipes-hub/RecipeCostLine";
import { ingredientLine, specificPhoto } from "@/components/recipes-hub/SuggestionCard";
import SuggestionCarousel from "@/components/recipes-hub/SuggestionCarousel";
import { useAvoidChanged } from "@/components/recipes-hub/useAvoidChanged";
import Button from "@/components/ui/Button";
import RuleMark from "@/components/ui/RuleMark";
import Tag from "@/components/ui/Tag";
import { currentAccountOrNull, isCurrent, onAccountGone, onAccountReady, type AccountHandle } from "@/lib/device/account";
import { searchCatalogRecipes, type RecipeSearchResponse } from "@/lib/recipe-catalog-client";
import type { RecipeCandidate } from "@/lib/recipe-catalog/types";
import { quickRotation, QUICK_RECIPE_MINUTES } from "@/lib/recipes-hub/quick-rotation";
import { fitLabel, fitToday, recipePhoto, servingFacts, type Fit } from "@/lib/recipes-hub/hub";
import { phoneRulesKey, RecipeFreshness, recipesJudgedNow, shownRecipeRuleMark, useRecipeReader } from "@/lib/recipes/recipe-freshness";
import type { ServingMacros } from "@/lib/recipes/swap-contract";
import type { Macros } from "@/lib/types";
import HalalKosherNote from "@/components/HalalKosherNote";

export const CAROUSEL_LIMIT = 25;
export const FitTag = ({ fit }: { fit: Fit }) => {
  const label = fitLabel(fit);
  return label ? <Tag data-fit={fit.kind} size="md" tone={fit.kind === "fits" ? "sage" : "yellow"} className="self-start">{label}</Tag> : null;
};

function Details({ recipe, date, onPlanned, onSwapsActive }: {
  recipe: RecipeCandidate; date: string; onPlanned?: () => void; onSwapsActive: (a: boolean, s: ServingMacros) => void;
}) {
  const [adjusting, setAdjusting] = useState(false);
  const changed = useAvoidChanged(recipe); const ok = !changed && canFit(recipe);
  return <RecipeDetails recipe={recipe} titled={false} date={date} onSwapsActive={onSwapsActive}
    actions={<div role="group" aria-label={`${recipe.name} actions`} className="flex flex-col gap-2">
      <PutInMeal recipe={recipe} disabled={!ok} initialDate={date} onPlanned={onPlanned} />
      {adjusting ? <RecipePlanFlow recipe={recipe} initialDate={date} onPlanned={onPlanned} onClose={() => setAdjusting(false)} />
        : <Button block disabled={changed} onClick={() => setAdjusting(true)}>Adjust portion</Button>}
      {!ok && <p className="m-0 text-tiny text-muted">{changed ? "Your Avoid list changed. Search again before planning this recipe."
        : "Putting it in a meal needs complete energy and macro values. Adjust portion can still preview it."}</p>}
    </div>} />;
}

/** Swipeable recipe catalog row bound to the active account and rule freshness. */
export default function RecipeCarousel({ remaining, date, onPlanned, quick = false }: { quick?: boolean; remaining: Macros | null; date: string; onPlanned?: () => void }) {
  const [account, setAccount] = useState<AccountHandle | null>(currentAccountOrNull);
  const [recipes, setRecipes] = useState<RecipeCandidate[] | null>(null);
  const [failed, setFailed] = useState<"error" | "account" | null>(null);
  const { reader, stale } = useRecipeReader<RecipeSearchResponse>({
    apply: (r) => { setRecipes(r.recipes); setFailed(null); }, judged: (r) => recipesJudgedNow(r.recipes),
  });
  const shown = useRef(false);
  const [swapping, setSwapping] = useState<ReadonlyMap<string, ServingMacros>>(() => new Map());
  const swapsActive = useCallback((id: string, active: boolean, s: ServingMacros) => setSwapping((cur) => {
    const was = cur.get(id);
    if ((!active && !was) || (active && was && (["kcal", "protein", "carbs", "fat"] as const).every((k) => was[k] === s[k]))) return cur;
    const next = new Map(cur); if (active) next.set(id, s); else next.delete(id); return next;
  }), []);
  useEffect(() => { shown.current = recipes !== null; }, [recipes]);
  useEffect(() => {
    const reset = (next: AccountHandle | null, err: "account" | null) => { reader.clear(); setAccount(next); setRecipes(null); setFailed(err); };
    const gone = onAccountGone(() => reset(null, "account")); const ready = onAccountReady((n) => reset(n, null));
    return () => { gone(); ready(); };
  }, [reader]);
  const load = useCallback((h: AccountHandle) => void reader.read((sig) => isCurrent(h)
    ? searchCatalogRecipes({ query: "", limit: CAROUSEL_LIMIT, ...(quick && { maxMinutes: QUICK_RECIPE_MINUTES }) }, sig) : Promise.reject(new Error("Account changed.")))
    .then((o) => { if (o.status === "failed" && isCurrent(h) && !shown.current) setFailed("error"); }), [reader, quick]);
  const retry = useCallback(() => { if (account && isCurrent(account)) { setFailed(null); load(account); } }, [account, load]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (account) load(account); }, [account?.userId, account?.epoch, load]);
  useEffect(() => {
    if (failed !== "error") return;
    window.addEventListener("online", retry); return () => window.removeEventListener("online", retry);
  }, [failed, retry]);

  if (failed === "account") return <p role="status" className="m-0 text-caption text-graphite">Account changed. Close and reopen.</p>;
  if (failed) return <div className="flex flex-col items-start gap-2">
    <p role="status" className="m-0 text-caption text-graphite">The recipe catalog didn’t load. Try again, or ask below.</p>
    <Button onClick={retry}>Try again</Button></div>;
  if (!recipes) return <p role="status" className="m-0 text-caption text-graphite">Loading recipes…</p>;
  const phoneKey = phoneRulesKey();
  const options = quick ? quickRotation(recipes, date, (r) => !stale && r.ruleMarkRulesKey === phoneKey
    && shownRecipeRuleMark(r, stale, phoneKey) === null) : recipes;
  if (quick && !options.length) return <p role="status" className="m-0 text-caption text-muted">
    {stale ? "Checking your food rules…" : "No quick recipes cleared your food rules. Try the full recipe catalog."}</p>;
  if (!recipes.length) return <div className="flex flex-col gap-2">
    <p role="status" className="m-0 text-caption text-graphite">No catalog recipes fit your food rules yet.</p>
    <HalalKosherNote /></div>;
  const tagOf = (r: RecipeCandidate, facts: Parameters<typeof fitToday>[0], mark: boolean, showCost: boolean) => (
    <span className="flex flex-wrap items-center gap-1">
    {quick && <Tag size="md">{r.totalMinutes} min</Tag>}
    <FitTag fit={fitToday(facts, remaining)} />
    {mark && <RuleMark variant="tag" mark={shownRecipeRuleMark(r, stale, phoneKey)} className="self-start" />}
    {showCost && r.cost && <span className="basis-full text-tiny"><RecipeCostLine cost={r.cost} protein={servingFacts(r).protein} /></span>}
  </span>);
  return <RecipeFreshness.Provider value={{ stale }}>
    <section aria-label="Recipe catalog" className="flex min-w-0 flex-col">
      <SuggestionCarousel label="Recipes" edge={quick ? "tray" : "bleed"} items={options.map((r) => {
        const swapped = swapping.get(r.recipeId); const pub = servingFacts(r); const facts = swapped ?? pub;
        return {
          id: r.recipeId, name: r.name, image: specificPhoto(recipePhoto(r)),
          description: ingredientLine([...r.ingredients].sort((a, b) => a.seq - b.seq)),
          values: { kcal: facts.kcal, protein: facts.protein, carbs: null, fat: null },
          only: (["kcal", "protein"] as const).filter((k) => !swapped || swapped[k] !== null),
          tag: tagOf(r, pub, true, true), openTag: tagOf(r, facts, false, !swapped),
          detail: <Details recipe={r} date={date} onPlanned={onPlanned} onSwapsActive={(a, s) => swapsActive(r.recipeId, a, s)} />,
        };
      })} />
    </section>
  </RecipeFreshness.Provider>;
}
