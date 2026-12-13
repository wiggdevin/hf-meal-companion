"use client";

import { useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { currentAccountOrNull, isAccountClosing, isCurrent, onAccountGone, type AccountHandle } from "@/lib/device/account";
import type { RecipeCandidate } from "@/lib/recipe-catalog/types";
import { recipeRuleInputs, useRecipeRuleInputs, useShownRecipeRuleMark } from "@/lib/recipes/recipe-freshness";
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
function snapshot() {
  return pending && isCurrent(pending.owner) && !isAccountClosing() ? pending : null;
}
if (typeof window !== "undefined") onAccountGone(() => stage(null));

export function BasketLink({ recipe }: { recipe: RecipeCandidate }) {
  const changed = useAvoidChanged(recipe);
  const mark = useShownRecipeRuleMark(recipe);
  const [error, setError] = useState("");
  if (changed || mark || recipe.eligibility.status !== "eligible" || recipe.publicationState !== "published"
    || !recipe.ingredients.length || recipe.servings <= 0 || recipe.source.rightsKind === "link_only") return null;
  return <><Link href="/foods#shopping" prefetch={false} className="basket-link" onNavigate={(event) => {
    const owner = currentAccountOrNull();
    if (!owner || isAccountClosing()) { event.preventDefault(); setError("Sign in to open Shopping."); return; }
    if (snapshot() && pending?.recipe.revisionId !== recipe.revisionId) {
      event.preventDefault(); setError("Review your current basket in Shopping first."); return;
    }
    stage({ owner, recipe, rules: recipeRuleInputs() });
    if (window.location.pathname === "/foods") {
      event.preventDefault();
      window.location.hash = "shopping";
      window.scrollTo({ top: 0 });
    }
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
  const stale = rules !== draft.rules;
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
    if (busy || !selected.length || snapshot() !== draft || recipeRuleInputs() !== draft.rules) return;
    setBusy(true); setMessage("");
    try {
      await add(selected.slice(0, MAX_QUICK_ITEMS));
      if (snapshot() === draft && selected.length <= MAX_QUICK_ITEMS) stage(null);
    } catch (error) {
      if (snapshot() === draft) setMessage(error instanceof Error ? error.message : "Could not save the basket.");
    } finally { setBusy(false); }
  }
  return <Kit className="shopping-basket">
    <div className="sheet">
      <div className="sheetTitle">Review basket<button type="button" aria-label="Discard basket" disabled={busy}
        onClick={() => stage(null)}><Icon name="x" /></button></div>
      <h3>{recipe.name}</h3>
      {stale ? <p role="alert">Your rules changed. Close this basket and check the recipe again.</p> : <>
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
        {message && <p role="alert">{message}</p>}
        <button type="button" className="primary" disabled={busy || !selected.length || selected.some((s) => s.length > 160)}
          onClick={() => void confirm()}>{busy ? "Adding…" : "Add " + Math.min(selected.length, MAX_QUICK_ITEMS) + " to list"}</button>
      </>}
    </div>
  </Kit>;
}
