"use client";
import { useEffect, useRef, useState } from "react";
import type { RecipeSwaps } from "@/components/recipes-hub/IngredientSwap";
import Button from "@/components/ui/Button";
import { AccountChanged, accountHandle } from "@/lib/device/account";
import type { RecipeCandidate } from "@/lib/recipe-catalog/types";
import { localAvoidMark, phoneRulesKey, RECIPE_RECHECK_MARK, useRecipeRuleInputs, useShownRecipeRuleMark } from "@/lib/recipes/recipe-freshness";
import { localToday } from "@/lib/shopping/labels";
import { recipeNeeds, type RecipeItem } from "@/lib/shopping/recipe-lines";
import type { RecipeJob, RecipeOnList } from "@/lib/shopping/recipe-to-list";

export const LIST_FAILED = "Couldn't add to your shopping list. Check your connection and try again.";
export const LIST_SWAPS_UNCHECKED = "Your swaps could not be checked against your food rules, so nothing was added.";
export const LIST_AVOID_CHANGED = "Your Avoid list changed, so nothing was added. Tap Add again.";
export const LIST_STOPPED = "Your food rules changed meanwhile, so the rest was not added. Tap Add again.";
export const LIST_RECHECK = "Your food rules changed. Search again, then add these ingredients.";
export const LIST_ALREADY = "This recipe is on your shopping list already.";

/** One line for each thing that happened. `sig` ties a result to the ingredients it was about; null holds whatever is wanted now.
 * `retry`: the foods that did not save, and the add that they belong to. `again`: this recipe is on the list, and more of it is asked for. */
type Outcome = { sig: string | null; text: string; error: boolean; again?: boolean; retry?: { foods: string[]; job: RecipeJob } };

function report({ added, more, already, check, home, failed }: RecipeOnList): string {
  const named = (what: string, names: readonly string[]) => (names.length ? `${what}: ${names.join("; ")}.` : "");
  if (already.length && !added.length && !more.length && !failed.length && !check.length) return [LIST_ALREADY, named("In your kitchen", home)].filter(Boolean).join("\n");
  return [
    added.length ? `Added ${added.length} to your shopping list.` : "", named("More of", more), named("On it already, check the amount", check),
    named("On it already from this recipe", already), named("Left out, in your kitchen", home), named("Couldn't add", failed),
  ].filter(Boolean).join("\n");
}

export default function RecipeToList({ recipe, checked, swaps, servings }: { recipe: RecipeCandidate; checked: readonly number[]; swaps: RecipeSwaps; servings: number }) {
  useRecipeRuleInputs();
  // Asked without ingredients: an Avoid mark would otherwise hide that the recipe was judged under old rules.
  const stale = useShownRecipeRuleMark({ ...recipe, ingredients: [] }) === RECIPE_RECHECK_MARK;
  // A block the server judged cannot be traced to one ingredient, so the whole recipe stays off the list.
  const blocked = recipe.ruleMark?.verdict === "blocked" || recipe.eligibility.status === "blocked";
  // What a pending add reads just before it writes, and before it says how it went.
  const latest = useRef({ stale, blocked, sig: "" });
  const [busy, setBusy] = useState(false), [outcome, setOutcome] = useState<Outcome | null>(null);
  const lock = useRef(false);
  const hidden = recipe.source.rightsKind === "link_only" || blocked;

  const needed = recipe.ingredients.filter((item) => item.required && !checked.includes(item.seq)).sort((a, b) => a.seq - b.seq)
    .map((item): RecipeItem => {
      const swap = swaps.swaps.find((s) => s.seq === item.seq);
      // The swap takes the weight of what it replaces, and nobody knows what it weighs in the shop.
      return swap ? { seq: item.seq, name: swap.name, foodRefId: swap.foodRefId, state: item.state === "cooked" ? "cooked" : "as_purchased", grams: item.grams, purchaseGrams: null, purchaseConversionStatus: "unknown",
        ...(item.grams === null ? { quantity: item.quantity, unit: item.unit } : { quantity: item.grams, unit: "g" }) } : item;
    });
  const allowed = () => needed.filter((line) => !localAvoidMark([line]));
  const wanted = allowed(), held = needed.length - wanted.length, names = JSON.stringify(wanted.map((line) => line.name)), sig = `${servings} ${names}`;
  useEffect(() => { latest.current = { stale, blocked, sig }; });
  if (hidden || !needed.length) return null;
  const count = recipeNeeds(recipe, wanted, 1, [], false, "").length;
  const current = outcome && (outcome.sig === null || outcome.sig === sig) ? outcome : null;
  const retry = current?.retry;

  async function add(again = false) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setOutcome(null);
    try {
      const account = accountHandle(), rulesAtTap = phoneRulesKey();
      if (swaps.swaps.length) {
        const checkedSwaps = await swaps.recheck();
        if (!checkedSwaps || checkedSwaps.cleared) { setOutcome({ sig: null, text: LIST_SWAPS_UNCHECKED, error: true }); return; }
      }
      const { putRecipeOnList, newRecipeJob } = await import("@/lib/shopping/recipe-to-list");
      const job = retry?.job ?? newRecipeJob();
      let refused = "";
      const done = await putRecipeOnList(account, {
        recipe, items: wanted, servings, again, only: retry?.foods, job, today: localToday(), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
        // Food rules can change while the swaps and the list are being read.
        allowed: () => {
          refused = latest.current.stale || latest.current.blocked || phoneRulesKey() !== rulesAtTap ? LIST_RECHECK : JSON.stringify(allowed().map((line) => line.name)) !== names ? LIST_AVOID_CHANGED : "";
          return !refused;
        },
      });
      if (!done) { setOutcome({ sig: null, text: refused, error: true }); return; }
      const { added, more, already, failed } = done;
      const said = { sig: refused ? null : latest.current.sig, text: [report(done), refused && LIST_STOPPED].filter(Boolean).join("\n"), error: failed.length > 0 };
      // The servings or the ticks changed meanwhile: the result is still shown, and the next tap starts from what is wanted now.
      if (refused || latest.current.sig !== sig) setOutcome(said);
      else setOutcome(failed.length ? { ...said, again, retry: { foods: failed, job } } : { ...said, again: already.length > 0 && !added.length && !more.length });
    } catch (error) {
      if (!(error instanceof AccountChanged)) {
        const soon = error instanceof Error && error.message.startsWith("Shopping is coming soon");
        setOutcome({ sig: latest.current.sig, text: soon ? error.message : LIST_FAILED, error: true, ...(latest.current.sig === sig ? { again, retry } : {}) });
      }
    } finally { lock.current = false; setBusy(false); }
  }

  return <div className="flex flex-col gap-1 pt-2">
    {!stale && count > 0 && <Button block status={busy ? "pending" : undefined} onClick={() => void add(current?.again)}>
      {retry ? `Retry ${retry.foods.length} not added` : current?.again ? `Add ${servings} more ${servings === 1 ? "serving" : "servings"}` : `Add ${count} to shopping list`}
    </Button>}
    {stale && current?.text !== LIST_RECHECK && <p className="m-0 text-caption text-graphite">{LIST_RECHECK}</p>}
    {held > 0 && <p className="m-0 text-tiny text-muted">{held} left out: on your Avoid list.</p>}
    <p aria-live="polite" className="m-0 whitespace-pre-line break-words text-caption text-graphite empty:sr-only">{current && !current.error ? current.text : ""}</p>
    {current?.error && <p role="alert" className="m-0 whitespace-pre-line break-words text-caption text-graphite">{current.text}</p>}
  </div>;
}
