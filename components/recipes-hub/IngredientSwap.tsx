"use client";
/**
 * Ingredient swaps in a recipe's details (Phase 20 2a R6, D11). View state only: nothing is saved,
 * planned or sent to the list, and Reset restores the published recipe.
 *
 * `useRecipeSwaps` holds the swaps and the one line's offer, each with the instant it lapses (the
 * server's next rule boundary, which moves no token). Candidates show only when the route answered
 * under the server's current rules token, read before and after the request
 * (`currentSwapOffer`); a pick is kept only when the re-check of the whole set passes under the
 * set's own token (`recheckSwaps`), and both are applied only while that token is the newest this
 * phone has seen and no local Avoid holds the food. A failed or stale re-check, a moved token, a passed boundary, a
 * change of the phone's rule inputs, a new revision or the account leaving clears every swap.
 * `version` changes with every change of the set, so Cook mode (which reads the live set) drops
 * swaps that were cleared or reset while it was opening or open.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import Button from "@/components/ui/Button";
import { currentAccountOrNull, onAccountGone } from "@/lib/device/account";
import type { RecipeIngredient } from "@/lib/recipe-catalog/types";
import { isNewestRulesToken } from "@/lib/foods/rules-epoch";
import type { RulesToken } from "@/lib/foods/world/freshness";
import { localAvoidMark, usePhoneRuleInputs, useRecipeRuleInputs } from "@/lib/recipes/recipe-freshness";
import { currentSwapOffer, recheckSwaps, type CheckedSwaps, type SwapClientDeps, type SwapRecipe } from "@/lib/recipes/swap-client";
import type { AppliedSwap, SwapCandidate } from "@/lib/recipes/swap-contract";

export const SWAPS_CLEARED = "Swaps cleared: they could not be checked against your current food rules.";
export const NO_SWAP = "No swap fits your food rules for this ingredient.";

type Offer = { seq: number; candidates: SwapCandidate[] | null; validUntil: number | null; token?: RulesToken };
type Held = { swaps: AppliedSwap[]; validUntil: number | null; version: number };

export type RecipeSwaps = ReturnType<typeof useRecipeSwaps>;
/** What Cook mode needs from the swaps: the live set, its version and a lifecycle re-check. */
export type SwapLifecycle = Pick<RecipeSwaps, "swaps" | "version" | "recheck">;

const NONE: Held = { swaps: [], validUntil: null, version: 0 };
/** Asked again at the moment an answer is applied, whatever was true while it was read. */
function newestToken(token: RulesToken): boolean {
  const account = currentAccountOrNull();
  return account !== null && isNewestRulesToken(token, account.userId);
}
const lapsed = (validUntil: number | null, now: number) => validUntil !== null && now >= validUntil;

export function useRecipeSwaps(recipe: SwapRecipe, deps: SwapClientDeps = {}) {
  const [held, setHeld] = useState<Held>(NONE);
  const [offer, setOffer] = useState<Offer | null>(null);
  const [picking, setPicking] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const generation = useRef(0);
  const heldRef = useRef(held);
  useLayoutEffect(() => { heldRef.current = held; }, [held]);
  const now = deps.now ?? Date.now;
  const inputs = usePhoneRuleInputs();
  useRecipeRuleInputs(); // renders again when a newer server token is seen
  const key = `${recipe.recipeId}|${recipe.revisionId}|${inputs}`;
  const [seen, setSeen] = useState(key);
  if (seen !== key) {
    setSeen(key);
    // A tap under way ends here too, so it says so.
    if (held.swaps.length > 0 || picking !== null || offer?.candidates === null) setNotice(SWAPS_CLEARED);
    setHeld({ swaps: [], validUntil: null, version: held.version + 1 }); setOffer(null); setPicking(null);
  }
  // A newer server token ends what is kept or offered, while a pick is checked too. The ask or the
  // pick under way goes on: it reads the token itself, before and after, and ends with its own answer
  // or the notice.
  else {
    if (held.swaps.length > 0 && !newestToken(held.swaps[0].token)) {
      setNotice(SWAPS_CLEARED);
      setHeld({ swaps: [], validUntil: null, version: held.version + 1 });
    }
    if (offer?.token && !newestToken(offer.token)) setOffer(null);
  }
  useEffect(() => { generation.current += 1; }, [key]);

  function clearAll(message: string | null) {
    generation.current += 1;
    setHeld((current) => ({ swaps: [], validUntil: null, version: current.version + 1 }));
    setOffer(null); setPicking(null); setNotice(message);
  }
  const clearRef = useRef(clearAll);
  useLayoutEffect(() => { clearRef.current = clearAll; });
  useEffect(() => onAccountGone(() => clearRef.current(null)), []);

  // The rule boundary moves no token: at it, the set and any offer lapse (also on return to the tab).
  const until = [held.swaps.length > 0 ? held.validUntil : null, offer?.validUntil ?? null]
    .filter((at): at is number => at !== null);
  const next = until.length ? Math.min(...until) : null;
  useEffect(() => {
    if (next === null) return;
    let id = 0;
    const expire = () => {
      // A timer can fire a little before the wall clock reaches the boundary: wait out the rest.
      if (now() < next) {
        window.clearTimeout(id);
        id = window.setTimeout(expire, next - now());
        return;
      }
      clearRef.current(heldRef.current.swaps.length > 0 ? SWAPS_CLEARED : null);
    };
    id = window.setTimeout(expire, Math.max(0, next - now()));
    document.addEventListener("visibilitychange", expire);
    return () => { window.clearTimeout(id); document.removeEventListener("visibilitychange", expire); };
  }, [next, now]);

  /** True when the held set has lapsed; then it is cleared. */
  function expiredNow(): boolean {
    const current = heldRef.current;
    if (current.swaps.length === 0 || !lapsed(current.validUntil, now())) return false;
    clearAll(SWAPS_CLEARED);
    return true;
  }

  const usable = (kept: CheckedSwaps) => kept.swaps.every((swap) => newestToken(swap.token))
    && !localAvoidMark(kept.swaps) && !lapsed(kept.validUntil, now());

  async function ask(seq: number) {
    if (expiredNow()) return;
    const mine = ++generation.current;
    const account = currentAccountOrNull();
    setOffer({ seq, candidates: null, validUntil: null }); setNotice(null);
    const read = account ? await currentSwapOffer(account, recipe, seq, heldRef.current.swaps, deps) : null;
    if (mine !== generation.current) return;
    const got = read && newestToken(read.token) ? read : null;
    // A new offer that cannot be used under the current rules cannot vouch for the set either.
    if (!got && heldRef.current.swaps.length > 0) { clearAll(SWAPS_CLEARED); return; }
    setOffer({ seq, candidates: (got?.candidates ?? []).filter((candidate) => !localAvoidMark([candidate])),
      validUntil: got?.validUntil ?? null, token: got?.token });
  }

  async function pick(candidate: SwapCandidate, seq: number) {
    if (expiredNow()) return;
    const mine = ++generation.current;
    const account = currentAccountOrNull();
    setPicking(seq);
    const set = [...heldRef.current.swaps.filter((swap) => swap.seq !== seq), { seq, ...candidate }];
    const kept = account ? await recheckSwaps(account, recipe, set, deps) : null;
    if (mine !== generation.current) return;
    if (kept && usable(kept)) {
      setHeld((current) => ({ swaps: kept.swaps, validUntil: kept.validUntil, version: current.version + 1 }));
      setOffer(null); setPicking(null); setNotice(null);
    } else clearAll(SWAPS_CLEARED);
  }

  /**
   * Cook's re-check, through the same lifecycle: the fresh set replaces the held one, a failure
   * clears it. The version it set, or null when there were no swaps, it failed or was superseded.
   */
  async function recheck(): Promise<{ version: number; cleared: boolean } | null> {
    if (heldRef.current.swaps.length === 0) return null;
    if (expiredNow()) return { version: -1, cleared: true };
    const mine = ++generation.current;
    const account = currentAccountOrNull();
    const kept = account ? await recheckSwaps(account, recipe, heldRef.current.swaps, deps) : null;
    if (mine !== generation.current) return null;
    if (!kept || !usable(kept)) { clearAll(SWAPS_CLEARED); return { version: -1, cleared: true }; }
    const version = heldRef.current.version + 1;
    setHeld({ swaps: kept.swaps, validUntil: kept.validUntil, version });
    return { version, cleared: false };
  }

  return { swaps: held.swaps, version: held.version, offer, picking, notice, ask, pick, recheck,
    reset: () => clearAll(null), cleared: () => clearAll(SWAPS_CLEARED), close: () => setOffer(null) };
}

/** The Swap section of one ingredient's More panel. No Swap on a line with no grams. */
export function SwapSection({ item, state }: { item: RecipeIngredient; state: RecipeSwaps }) {
  if (item.grams === null) return null;
  const offer = state.offer?.seq === item.seq ? state.offer : null;
  const swapped = state.swaps.find((swap) => swap.seq === item.seq);
  return <div className="flex w-full flex-col gap-2">
    <div className="flex flex-wrap items-center gap-2">
      <Button size="sm" variant="secondary" status={(offer ? offer.candidates === null : state.picking === item.seq) ? "pending" : undefined}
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
