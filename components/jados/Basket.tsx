"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { currentAccountOrNull, isAccountClosing, isCurrent, onAccountGone, type AccountHandle } from "@/lib/device/account";
import type { RecipeCandidate } from "@/lib/recipe-catalog/types";
import { getCatalogRecipe, goneRecipe } from "@/lib/recipe-catalog-client";
import { RECIPE_RECHECK } from "@/lib/foods/rule-marks";
import { localAvoidMark, phoneRulesKey, recipeRuleInputs, useRecipeReader, useRecipeRuleInputs,
  useShownRecipeRuleMark } from "@/lib/recipes/recipe-freshness";
import { displayAmount } from "@/lib/recipes/preview-display";
import type { PantryItem, ShoppingLine } from "@/lib/shopping/types";
import { MAX_QUICK_ITEMS } from "@/lib/shopping/quick-add";
import { useAvoidChanged } from "@/components/recipes-hub/useAvoidChanged";
import { Kit, Icon } from "./Kit";

type Draft = { owner: AccountHandle; recipe: RecipeCandidate; rules: string };
let pending: Draft | null = null;
const listeners = new Set<() => void>();
function stage(next: Draft | null) {
  pending = next;
  listeners.forEach((listener) => listener());
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
/** The same basket, though a re-read may have replaced its recipe and rules stamp. */
function staged(draft: Draft) {
  const now = snapshot();
  return now !== null && now.owner === draft.owner && now.recipe.revisionId === draft.recipe.revisionId;
}
function snapshot() {
  return pending && isCurrent(pending.owner) && !isAccountClosing() ? pending : null;
}
if (typeof window !== "undefined") onAccountGone(() => stage(null));

const plannable = (recipe: RecipeCandidate) =>
  recipe.eligibility.status === "eligible" && recipe.publicationState === "published";

/** A recipe that is gone is an answer too. */
const judgedNow = (next: RecipeCandidate | null) => !next || next.ruleMarkRulesKey === phoneRulesKey();

export function BasketLink({ recipe }: { recipe: RecipeCandidate }) {
  const changed = useAvoidChanged(recipe);
  const mark = useShownRecipeRuleMark(recipe);
  const [error, setError] = useState("");
  if (changed || mark || !plannable(recipe) || !recipe.ingredients.length || recipe.servings <= 0 || recipe.source.rightsKind === "link_only") return null;
  return <><Link href="/shop" prefetch={false} className="basket-link" onNavigate={(event) => {
    const owner = currentAccountOrNull();
    if (!owner || isAccountClosing()) { event.preventDefault(); setError("Sign in to open Shopping."); return; }
    if (snapshot() && pending?.recipe.revisionId !== recipe.revisionId) {
      event.preventDefault(); setError("Review your current basket in Shop first."); return;
    }
    stage({ owner, recipe, rules: recipeRuleInputs() });
  }}><Icon name="foods" size={17} /> Review basket</Link>{error && <small role="alert">{error}</small>}</>;
}

type Props = { lines: ShoppingLine[]; pantry: PantryItem[]; add: (items: string[]) => Promise<void> };

export default function Basket(props: Props) {
  const draft = useSyncExternalStore(subscribe, snapshot, () => null);
  return draft && <Review {...props} key={draft.owner.epoch + draft.recipe.revisionId} draft={draft} />;
}

const key = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

function Review({ draft, lines, pantry, add }: Props & { draft: Draft }) {
  const { recipe } = draft;
  const rules = useRecipeRuleInputs();
  const [count, setCount] = useState(1);
  const [choices, setChoices] = useState<Record<number, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  // The recipe was clear under `draft.rules`. Once the rules move it is read again: clear under the
  // newest rules, the basket goes on with its servings and ticks; otherwise it stops here.
  const stale = rules !== "" && rules !== draft.rules;
  const avoided = useAvoidChanged(recipe);
  const [refused, setRefused] = useState(false);
  const { reader } = useRecipeReader<RecipeCandidate | null>({
    apply: (next, inputs) => {
      // Unjudged, or read under rules that moved since: it says nothing, and the reader asks again.
      if (!staged(draft) || !judgedNow(next) || inputs !== recipeRuleInputs()) return;
      if (!next || next.ruleMark || !plannable(next) || next.revisionId !== recipe.revisionId) setRefused(true);
      else { setRefused(false); stage({ ...draft, recipe: next, rules: inputs }); }
    },
    judged: judgedNow, retryAsks: true,
  });
  const { recipeId } = recipe;
  useEffect(() => {
    // The first move asks; from then on the reader follows every later one itself.
    if (stale) void reader.read((signal) => getCatalogRecipe(recipeId, signal).catch(goneRecipe));
  }, [stale, recipeId, reader]);
  const stopped = refused || avoided || localAvoidMark(recipe.ingredients) !== null;
  const rows = recipe.ingredients.map((item) => {
    const amount = item.quantity * count / recipe.servings;
    const text = item.name + " · " + displayAmount(amount, 2) + " " + item.unit;
    const listed = lines.some((line) => key(line.name) === key(text));
    const have = pantry.some((p) => !p.ruleMark && key(p.name) === key(item.name)
      && p.confirmedGrams !== null && item.grams !== null && p.confirmedGrams >= item.grams * count / recipe.servings);
    const checked = !listed && (choices[item.seq] ?? (item.required && !have));
    return { id: item.seq, text, listed, have, checked };
  });
  const selected = Array.from(new Set(rows.filter((row) => row.checked).map((row) => row.text)));
  async function confirm() {
    if (busy || !selected.length || !staged(draft)) return;
    if (recipeRuleInputs() !== draft.rules) {
      setMessage(RECIPE_RECHECK); return;
    }
    setBusy(true); setMessage("");
    try {
      await add(selected.slice(0, MAX_QUICK_ITEMS));
      if (staged(draft) && selected.length <= MAX_QUICK_ITEMS) stage(null);
    } catch (error) {
      if (staged(draft)) setMessage(error instanceof Error ? error.message : "Could not save the basket.");
    } finally { setBusy(false); }
  }
  return <Kit className="shopping-basket">
    <div className="sheet">
      <div className="sheetTitle">Review basket<button type="button" aria-label="Discard basket" disabled={busy}
        onClick={() => stage(null)}><Icon name="x" /></button></div>
      <h3>{recipe.name}</h3>
      {stopped ? <p role="alert" aria-live="assertive">Your rules changed. Close this basket and check the recipe again.</p>
        : stale ? <p role="status" aria-live="polite">{RECIPE_RECHECK}</p> : <>
        <div className="row">
          <button type="button" aria-label="Fewer servings" disabled={busy || count === 1} onClick={() => setCount(count - 1)}>−</button>
          <b>{count} {count === 1 ? "serving" : "servings"}</b>
          <button type="button" aria-label="More servings" disabled={busy || count === 20} onClick={() => setCount(count + 1)}>+</button>
        </div>
        {rows.map((row) => <label key={row.id} className="row">
          <span>{row.text}{row.listed ? " · Listed" : row.have ? " · In pantry" : ""}</span>
          <input type="checkbox" disabled={busy || row.listed} checked={row.checked}
            onChange={() => setChoices({ ...choices, [row.id]: !row.checked })} />
        </label>)}
        <p>Recipe amounts. Check pack sizes before buying.</p>
        {message && <p role="alert" aria-live="assertive">{message}</p>}
        <button type="button" className="primary" disabled={busy || !selected.length || selected.some((s) => s.length > 160)}
          onClick={() => void confirm()}>{busy ? "Adding…" : "Add " + Math.min(selected.length, MAX_QUICK_ITEMS) + " to list"}</button>
      </>}
    </div>
  </Kit>;
}
