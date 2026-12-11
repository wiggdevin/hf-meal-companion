"use client";
/**
 * Ingredient swaps in a recipe's details (Phase 20 2a R6, D11). View state only: nothing is saved,
 * planned or sent to the list, and Reset restores the published recipe.
 *
 * `useRecipeSwaps` holds the swaps and the one line's offer. Candidates show only when the route
 * answered under the server's current rules token (`currentSwapCandidates`); a pick is kept only when
 * the re-check of the whole set passes (`recheckSwaps`). A failed or stale re-check, a change of the
 * phone's rule inputs, a new revision or the account leaving clears every swap.
 */
import { useEffect, useRef, useState } from "react";
import Button from "@/components/ui/Button";
import { currentAccountOrNull, onAccountGone } from "@/lib/device/account";
import type { RecipeIngredient } from "@/lib/recipe-catalog/types";
import { useRecipeRuleInputs } from "@/lib/recipes/recipe-freshness";
import { currentSwapCandidates, recheckSwaps, type SwapClientDeps, type SwapRecipe } from "@/lib/recipes/swap-client";
import type { AppliedSwap, SwapCandidate } from "@/lib/recipes/swap-contract";

export const SWAPS_CLEARED = "Swaps cleared: they could not be checked against your current food rules.";
export const NO_SWAP = "No swap fits your food rules for this ingredient.";

type Offer = { seq: number; candidates: SwapCandidate[] | null };

export type RecipeSwaps = ReturnType<typeof useRecipeSwaps>;

export function useRecipeSwaps(recipe: SwapRecipe, deps: SwapClientDeps = {}) {
  const [swaps, setSwaps] = useState<AppliedSwap[]>([]);
  const [offer, setOffer] = useState<Offer | null>(null);
  const [picking, setPicking] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const generation = useRef(0);
  const inputs = useRecipeRuleInputs();
  const key = `${recipe.recipeId}|${recipe.revisionId}|${inputs}`;
  const [seen, setSeen] = useState(key);
  if (seen !== key) {
    setSeen(key);
    if (swaps.length > 0) setNotice(SWAPS_CLEARED);
    setSwaps([]); setOffer(null); setPicking(null);
  }
  useEffect(() => { generation.current += 1; }, [key]);
  useEffect(() => onAccountGone(() => {
    generation.current += 1;
    setSwaps([]); setOffer(null); setPicking(null); setNotice(null);
  }), []);

  function clearAll(message: string | null) {
    generation.current += 1;
    setSwaps([]); setOffer(null); setPicking(null); setNotice(message);
  }

  async function ask(seq: number) {
    const mine = ++generation.current;
    const account = currentAccountOrNull();
    setOffer({ seq, candidates: null }); setNotice(null);
    const candidates = account ? await currentSwapCandidates(account, recipe, seq, swaps, deps) : [];
    if (mine === generation.current) setOffer({ seq, candidates });
  }

  async function pick(candidate: SwapCandidate, seq: number) {
    const mine = ++generation.current;
    const account = currentAccountOrNull();
    setPicking(seq);
    const next = [...swaps.filter((swap) => swap.seq !== seq), { seq, ...candidate }];
    const kept = account ? await recheckSwaps(account, recipe, next, deps) : null;
    if (mine !== generation.current) return;
    if (kept) { setSwaps(kept); setOffer(null); setPicking(null); setNotice(null); }
    else clearAll(SWAPS_CLEARED);
  }

  return { swaps, offer, picking, notice, ask, pick,
    reset: () => clearAll(null), cleared: () => clearAll(SWAPS_CLEARED), close: () => setOffer(null) };
}

/** The Swap section of one ingredient's More panel. No Swap on a line with no grams. */
export function SwapSection({ item, state }: { item: RecipeIngredient; state: RecipeSwaps }) {
  if (item.grams === null) return null;
  const offer = state.offer?.seq === item.seq ? state.offer : null;
  const swapped = state.swaps.find((swap) => swap.seq === item.seq);
  return <div className="flex w-full flex-col gap-2">
    <div className="flex flex-wrap items-center gap-2">
      <Button size="sm" variant="secondary" status={offer && offer.candidates === null ? "pending" : undefined}
        disabled={state.picking !== null} onClick={() => void state.ask(item.seq)}>{`Swap ${swapped?.name ?? item.name}`}</Button>
      <span className="text-tiny text-muted">Same weight, macros recalculated.</span>
    </div>
    {offer?.candidates && (offer.candidates.length === 0
      ? <p role="status" className="m-0 text-tiny text-muted">{NO_SWAP}</p>
      : <ul aria-label={`Swaps for ${item.name}`} className="m-0 flex list-none flex-wrap gap-2 p-0">
        {offer.candidates.map((candidate) => <li key={candidate.foodRefId}>
          <Button size="sm" variant="outline" disabled={state.picking !== null}
            status={state.picking === item.seq ? "pending" : undefined}
            onClick={() => void state.pick(candidate, item.seq)}>{`Use ${candidate.name}`}</Button>
        </li>)}
      </ul>)}
  </div>;
}

/** Under the ingredient list: the notice, and Reset while any swap is applied. */
export function SwapFooter({ state }: { state: RecipeSwaps }) {
  if (state.swaps.length === 0 && !state.notice) return null;
  return <div className="flex flex-wrap items-center gap-2 pt-1">
    {state.notice && <p role="status" className="m-0 text-caption text-graphite">{state.notice}</p>}
    {state.swaps.length > 0 && <>
      <span className="text-tiny text-muted">{state.swaps.length} swapped. Macros are estimated. Nothing is saved.</span>
      <Button size="sm" variant="ghost" onClick={state.reset}>Reset swaps</Button>
    </>}
  </div>;
}
