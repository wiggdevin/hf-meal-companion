"use client";

import { Check, MoreHorizontal } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { RecipeCookButton } from "@/components/cook/CookButtons";
import ServingsStepper from "@/components/cook/ServingsStepper";
import { RecipeArt, RecipeLabel } from "@/components/jados/Recipe";
import DietBadge from "@/components/nutrition/DietBadge";
import RecipeFacets from "@/components/nutrition/RecipeFacets";
import RecipeNutrition, { ServingKcal } from "@/components/nutrition/RecipeNutrition";
import RecipeToList from "@/components/recipes-hub/RecipeToList";
import { SwapFooter, SwapSection, useRecipeSwaps, type RecipeSwaps } from "@/components/recipes-hub/IngredientSwap";
import Button from "@/components/ui/Button";
import { DisclosurePanel } from "@/components/ui/Disclosure";
import RuleMark from "@/components/ui/RuleMark";
import { CARD_AMOUNT, CARD_BODY, CARD_META, CARD_SECTION, MEAL_TITLE } from "@/lib/design/meal-type";
import { currentAccountOrNull, isCurrent } from "@/lib/device/account";
import { setFoodMembership } from "@/lib/foods/prefs-client";
import { RECIPE_MACROS, type RecipeCandidate, type RecipeNutrient } from "@/lib/recipe-catalog/types";
import { recipeDietFacts } from "@/lib/recipes-hub/diet";
import { macroFacts, recipePhoto } from "@/lib/recipes-hub/hub";
import { displayAmount, displayMinutes } from "@/lib/recipes/preview-display";
import { useShownRecipeRuleMark } from "@/lib/recipes/recipe-freshness";
import { readRecipeChecks, writeRecipeChecks } from "@/lib/recipes/session-checks";
import { swappedServing, type ServingMacros } from "@/lib/recipes/swap-contract";
import { foodMarkQueued } from "@/lib/sync/queued-marks";

const nutrient = (label: string, ev: RecipeNutrient) =>
  ev.status === "unknown" || ev.value === null ? `${label}: unknown` : `${label}: ${displayAmount(ev.value)}${ev.status === "estimated" ? " (estimated)" : ""}`;
const MOST_SERVINGS = 20;
const SectionTitle = ({ children, count }: { children: ReactNode; count?: string }) => (
  <div className="flex items-baseline justify-between gap-3">
    <h4 className={`m-0 ${CARD_SECTION}`}>{children}</h4>{count && <span className={`${CARD_META} tabular-nums`}>{count}</span>}
  </div>
);

function Ingredients({ recipe, swaps }: { recipe: RecipeCandidate; swaps: RecipeSwaps }) {
  const [openSeq, setOpenSeq] = useState<number | null>(null), [avoiding, setAvoiding] = useState<string | null>(null);
  const [avoidMessage, setAvoidMessage] = useState<string | null>(null);
  const [checked, setChecked] = useState<number[]>(() => readRecipeChecks(recipe.revisionId));
  // For the amounts here and on the shopping list.
  const [servings, setServings] = useState(recipe.servings), share = recipe.servings > 0 ? servings / recipe.servings : 1;
  // The recipe's own number as it is written. A scaled one is rounded: nobody weighs 266.67 g, and a quarter of a spoon is not zero.
  const amount = (n: number, unit: string) => `${displayAmount(n * share, share === 1 || n * share < 1 ? 2 : n * share >= 10 ? 0 : 1)} ${unit}`;
  const toggle = (seq: number) => setChecked((was) => {
    const next = was.includes(seq) ? was.filter((v) => v !== seq) : [...was, seq];
    writeRecipeChecks(recipe.revisionId, next); return next;
  });
  const ingredients = [...recipe.ingredients].sort((a, b) => a.seq - b.seq), instance = useId();
  function avoid(name: string) {
    const account = currentAccountOrNull(), same = () => (account === null ? currentAccountOrNull() === null : isCurrent(account));
    setAvoiding(name); setAvoidMessage(null);
    void setFoodMembership(name, "avoid", { acknowledge: true, ...(account ? { account } : {}) }).then(async (ack) => {
      if (!same()) return;
      setOpenSeq(null); window.dispatchEvent(new CustomEvent("recipe-avoid-changed", { detail: name }));
      const queued = ack === null && account !== null && await foodMarkQueued(account, name);
      if (same()) setAvoidMessage(queued ? `${name} is on Avoid on this phone and will sync. Then search again for updated results.` : `${name} added to your Avoid rules. Search again for updated results.`);
    }).catch(() => { if (same()) setAvoidMessage(`${name} could not be added to Avoid. Try again.`); }).finally(() => setAvoiding(null));
  }
  return <section aria-label="Ingredients" className="flex flex-col gap-1">
    <SectionTitle count={ingredients.length ? `${ingredients.length} items` : undefined}>Ingredients</SectionTitle>
    {ingredients.length > 0 && recipe.servings > 0 && <ServingsStepper value={servings} max={Math.max(MOST_SERVINGS, recipe.servings)} onChange={setServings} />}
    {ingredients.length ? <ul className="m-0 flex list-none flex-col p-0">{ingredients.map((item) => {
      const open = openSeq === item.seq, id = `${instance}-more-${item.seq}`, swap = swaps.swaps.find((r) => r.seq === item.seq);
      return <li key={item.seq} data-ingredient={item.name} className="border-b border-hairline last:border-transparent">
        <div className="flex min-h-11 items-center gap-2">
          <label className="relative flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3">
            <input type="checkbox" className="peer sr-only" checked={checked.includes(item.seq)} onChange={() => toggle(item.seq)} />
            <span aria-hidden="true" className="flex size-5 shrink-0 items-center justify-center rounded-full border border-charcoal/20 text-transparent peer-checked:border-primary peer-checked:bg-primary peer-checked:text-on-primary peer-focus-visible:ring-2 peer-focus-visible:ring-primary">
              <Check className="size-3.5" strokeWidth={2} aria-hidden="true" />
            </span>
            <span className="flex min-w-0 flex-col peer-checked:text-muted peer-checked:line-through">
              <span className={CARD_BODY}>{swap?.name ?? item.name}</span>
              {swap && <span className="text-tiny text-muted">Swapped for {item.name}</span>}
              {!item.required && <span className="text-tiny text-muted">optional</span>}
            </span>
          </label>
          <span className={`shrink-0 text-right ${CARD_AMOUNT}`}>{swap && item.grams !== null ? amount(item.grams, "g") : amount(item.quantity, item.unit)}</span>
          <Button variant="ghost" shape="circle" aria-label={`More for ${item.name}`} aria-expanded={open} aria-controls={id} onClick={() => setOpenSeq(open ? null : item.seq)} className="-mr-2 text-muted">
            <MoreHorizontal className="size-5" strokeWidth={2.5} aria-hidden="true" />
          </Button>
        </div>
        <DisclosurePanel id={id} open={open} keepMounted={false} className="flex flex-wrap items-center gap-2 pb-3 pl-8">
          <Button size="sm" disabled={avoiding !== null} onClick={() => avoid(item.name)} status={avoiding === item.name ? "pending" : undefined}>{`Avoid ${item.name}`}</Button>
          <span className="text-tiny text-muted">Adds it to your Avoid rules.</span>
          <SwapSection item={item} state={swaps} />
        </DisclosurePanel>
      </li>;
    })}</ul> : <p className="m-0 text-caption text-graphite">Ingredients missing. Find another recipe.</p>}
    {avoidMessage && <p role="status" className="m-0 text-caption text-graphite">{avoidMessage}</p>}
    <SwapFooter state={swaps} />
    <RecipeToList recipe={recipe} checked={checked} swaps={swaps} servings={servings} />
  </section>;
}

function Footer({ recipe }: { recipe: RecipeCandidate }) {
  const entries = Object.entries(recipe.nutritionPerServing), macros = new Set<string>(RECIPE_MACROS);
  const others = entries.filter(([k]) => !macros.has(k));
  const missing = entries.some(([, v]) => v.status === "unknown" || v.value === null);
  const estimated = entries.some(([, v]) => v.status === "estimated");
  const note = !entries.length ? "Nutrition incomplete. Exact fit is unavailable."
    : missing ? "Some nutrition values are missing. A reliable portion preview is unavailable."
      : estimated ? "Nutrition is estimated. A portion preview may be approximate. Exact fit is unavailable." : null;
  const extra = [
    recipe.activeMinutes === null ? "Active time not recorded" : `${displayMinutes(recipe.activeMinutes)} active`,
    recipe.yieldGrams === null ? "Yield not measured" : `Yield ${recipe.yieldGrams} g${recipe.yieldStatus === "estimated" ? " estimated" : ""}`,
  ];
  return <footer aria-label="About this recipe" className="flex flex-col gap-1 border-t border-hairline pt-3 text-tiny text-muted">
    {note && <p className="m-0">{note}</p>}
    {others.length > 0 && <p className="m-0">Also per serving: {others.map(([k, v]) => nutrient(k.replaceAll("_", " "), v)).join(" · ")}</p>}
    <p className="m-0">{extra.join(" · ")}</p>
    <p className="m-0">By {recipe.source.author}. {recipe.source.kitchenTested ? "Kitchen tested." : "Kitchen test not recorded."}</p>
    {recipe.source.sourceUrl && <a className="tap inline-flex min-h-11 items-center self-start text-caption text-graphite underline" href={recipe.source.sourceUrl} target="_blank" rel="noopener noreferrer">View source</a>}
  </footer>;
}

export default function RecipeDetails({ recipe, titled = true, actions, date, showRuleMark = true, onSwapsActive }: {
  recipe: RecipeCandidate; titled?: boolean; actions?: ReactNode; date?: string; showRuleMark?: boolean;
  onSwapsActive?: (active: boolean, serving: ServingMacros) => void;
}) {
  const ruleMark = useShownRecipeRuleMark(recipe), sourceOnly = recipe.source.rightsKind === "link_only";
  const facts = macroFacts(recipe), swaps = useRecipeSwaps(recipe), swapped = swaps.swaps.length > 0;
  const published = { kcal: facts.kcal.value, protein: facts.protein.value, carbs: facts.carbs.value, fat: facts.fat.value };
  const serving = swapped ? swappedServing(published, recipe.ingredients, recipe.servings, swaps.swaps) : published;
  const estimated = { kcal: swapped || facts.kcal.estimated, protein: swapped || facts.protein.estimated, carbs: swapped || facts.carbs.estimated, fat: swapped || facts.fat.estimated };
  const diet = swapped ? [] : recipeDietFacts(recipe), steps = [...recipe.steps].sort((a, b) => a.seq - b.seq);
  const tell = useRef(onSwapsActive);
  useEffect(() => { tell.current = onSwapsActive; });
  const { kcal, protein, carbs, fat } = serving;
  useEffect(() => { tell.current?.(swapped, { kcal, protein, carbs, fat }); }, [swapped, kcal, protein, carbs, fat]);
  useEffect(() => () => tell.current?.(false, published), []); // eslint-disable-line react-hooks/exhaustive-deps
  return <div data-recipe-details className="flex min-w-0 flex-col gap-4">
    <header className="flex flex-col gap-3">
      {titled && <>
        <RecipeArt name={recipe.name} photo={recipePhoto(recipe)} />
        <div className="flex items-start justify-between gap-3"><h3 className={`m-0 ${MEAL_TITLE.hero}`}>{recipe.name}</h3><ServingKcal kcal={serving.kcal} /></div>
      </>}
      <RecipeFacets cuisine={recipe.cuisine} minutes={recipe.totalMinutes} servings={recipe.servings} variant="line" />
      {showRuleMark && <RuleMark mark={ruleMark} />}
    </header>
    {!sourceOnly && <RecipeLabel recipe={recipe} serving={serving} swapped={swapped} estimated={Object.values(estimated).some(Boolean)} />}
    <RecipeNutrition serving={serving} estimated={estimated} date={date}
      badges={diet.length > 0 ? <ul aria-label="Diet" className="m-0 flex list-none flex-wrap gap-1.5 p-0">{diet.map((f) => <li key={f}><DietBadge fact={f} /></li>)}</ul> : undefined} />
    {actions}
    {!sourceOnly && steps.length > 0 && <div className="flex"><RecipeCookButton recipe={recipe} date={date} swaps={swaps} /></div>}
    {sourceOnly ? <p className="m-0 text-caption text-graphite">This source permits a link only. Open it for the full recipe.</p> : <>
      <Ingredients key={recipe.revisionId} recipe={recipe} swaps={swaps} />
      <section aria-label="Method" className="flex flex-col gap-2">
        <SectionTitle count={steps.length ? `${steps.length} step${steps.length === 1 ? "" : "s"}` : undefined}>Method</SectionTitle>
        {steps.length ? <ol role="list" className="m-0 flex list-none flex-col gap-2 p-0">{steps.map((step, i) => (
          <li key={step.seq} data-step-tone={i % 4} className="step-card flex gap-3 rounded-2xl p-3">
            <span aria-hidden="true" className="step-num flex size-7 shrink-0 items-center justify-center rounded-full text-tiny font-semibold tabular-nums">{i + 1}</span>
            <span className="sr-only">Step {i + 1}. </span><p className={`m-0 min-w-0 pt-0.5 ${CARD_BODY}`}>{step.text}</p>
          </li>
        ))}</ol> : <p className="m-0 text-caption text-graphite">Method missing. Find another recipe.</p>}
      </section>
    </>}
    <Footer recipe={recipe} />
  </div>;
}
