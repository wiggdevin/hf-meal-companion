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
const stage = (next: Draft | null) => { pending = next; listeners.forEach((l) => l()); };
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const snapshot = () => (pending && isCurrent(pending.owner) && !isAccountClosing() ? pending : null);
const staged = (draft: Draft) => {
  const now = snapshot();
  return now !== null && now.owner === draft.owner && now.recipe.revisionId === draft.recipe.revisionId;
};
if (typeof window !== "undefined") onAccountGone(() => stage(null));
const plannable = (r: RecipeCandidate) => r.eligibility.status === "eligible" && r.publicationState === "published";
const judgedNow = (next: RecipeCandidate | null) => !next || next.ruleMarkRulesKey === phoneRulesKey();
const key = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
export function BasketLink({ recipe }: { recipe: RecipeCandidate }) {
  const changed = useAvoidChanged(recipe), mark = useShownRecipeRuleMark(recipe), [error, setError] = useState("");
  if (changed || mark || !plannable(recipe) || !recipe.ingredients.length || recipe.servings <= 0
    || recipe.source.rightsKind === "link_only") return null;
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
function Review({ draft, lines, pantry, add }: Props & { draft: Draft }) {
  const { recipe } = draft, rules = useRecipeRuleInputs(), avoided = useAvoidChanged(recipe);
  const [count, setCount] = useState(1), [choices, setChoices] = useState<Record<number, boolean>>({});
  const [busy, setBusy] = useState(false), [message, setMessage] = useState(""), [refused, setRefused] = useState(false);
  const stale = rules !== "" && rules !== draft.rules;
  const { reader } = useRecipeReader<RecipeCandidate | null>({
    apply: (next, inputs) => {
      const usable = judgedNow(next) || next?.ruleMark?.verdict === "blocked";
      if (!staged(draft) || !usable || inputs !== recipeRuleInputs()) return;
      if (!next || next.ruleMark || !plannable(next) || next.revisionId !== recipe.revisionId) setRefused(true);
      else { setRefused(false); stage({ ...draft, recipe: next, rules: inputs }); }
    },
    judged: judgedNow, retryAsks: true,
  });
  useEffect(() => {
    if (stale) void reader.read((signal) => getCatalogRecipe(recipe.recipeId, signal).catch(goneRecipe));
  }, [stale, recipe.recipeId, reader]);
  const stopped = refused || avoided || localAvoidMark(recipe.ingredients) !== null;
  const rows = recipe.ingredients.map((item) => {
    const qty = item.quantity * count / recipe.servings, text = `${item.name} · ${displayAmount(qty, 2)} ${item.unit}`;
    const listed = lines.some((l) => key(l.name) === key(text));
    const have = pantry.some((p) => !p.ruleMark && key(p.name) === key(item.name)
      && p.confirmedGrams !== null && item.grams !== null && p.confirmedGrams >= item.grams * count / recipe.servings);
    return { id: item.seq, text, listed, have, checked: !listed && (choices[item.seq] ?? (item.required && !have)) };
  });
  const selected = Array.from(new Set(rows.filter((r) => r.checked).map((r) => r.text)));
  async function confirm() {
    if (busy || !selected.length || !staged(draft)) return;
    if (recipeRuleInputs() !== draft.rules) { setMessage(RECIPE_RECHECK); return; }
    setBusy(true); setMessage("");
    try {
      await add(selected.slice(0, MAX_QUICK_ITEMS));
      if (staged(draft) && selected.length <= MAX_QUICK_ITEMS) stage(null);
    } catch (error) { if (staged(draft)) setMessage(error instanceof Error ? error.message : "Could not save the basket."); }
    finally { setBusy(false); }
  }
  return <Kit className="shopping-basket"><div className="sheet">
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
            onChange={() => setChoices({ ...choices, [row.id]: !row.checked })} /></label>)}
        <p>Recipe amounts. Check pack sizes before buying.</p>
        {message && <p role="alert" aria-live="assertive">{message}</p>}
        <button type="button" className="primary" disabled={busy || !selected.length || selected.some((s) => s.length > 160)}
          onClick={() => void confirm()}>{busy ? "Adding…" : `Add ${Math.min(selected.length, MAX_QUICK_ITEMS)} to list`}</button>
      </>}
  </div></Kit>;
}
