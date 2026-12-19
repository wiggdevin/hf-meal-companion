"use client";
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
export type SwapLifecycle = Pick<RecipeSwaps, "swaps" | "version" | "recheck">;
const NONE: Held = { swaps: [], validUntil: null, version: 0 };
const newest = (t: RulesToken) => { const a = currentAccountOrNull(); return a !== null && isNewestRulesToken(t, a.userId); };
const lapsed = (until: number | null, now: number) => until !== null && now >= until;

/** View-only ingredient swaps bound to current food-rule tokens and server boundary expiry. */
export function useRecipeSwaps(recipe: SwapRecipe, deps: SwapClientDeps = {}) {
  const [held, setHeld] = useState<Held>(NONE);
  const [offer, setOffer] = useState<Offer | null>(null);
  const [picking, setPicking] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const gen = useRef(0); const heldRef = useRef(held);
  useLayoutEffect(() => { heldRef.current = held; }, [held]);
  const now = deps.now ?? Date.now;
  const inputs = usePhoneRuleInputs(); useRecipeRuleInputs();
  const key = `${recipe.recipeId}|${recipe.revisionId}|${inputs}`;
  const [seen, setSeen] = useState(key);
  if (seen !== key) {
    setSeen(key);
    if (held.swaps.length || picking !== null || offer?.candidates === null) setNotice(SWAPS_CLEARED);
    setHeld({ swaps: [], validUntil: null, version: held.version + 1 }); setOffer(null); setPicking(null);
  } else {
    if (held.swaps.length && !newest(held.swaps[0].token)) {
      setNotice(SWAPS_CLEARED); setHeld({ swaps: [], validUntil: null, version: held.version + 1 });
    }
    if (offer?.token && !newest(offer.token)) setOffer(null);
  }
  useEffect(() => { gen.current += 1; }, [key]);
  const clearAll = (msg: string | null) => {
    gen.current += 1; setHeld((c) => ({ swaps: [], validUntil: null, version: c.version + 1 }));
    setOffer(null); setPicking(null); setNotice(msg);
  };
  const clearRef = useRef(clearAll);
  useLayoutEffect(() => { clearRef.current = clearAll; });
  useEffect(() => onAccountGone(() => clearRef.current(null)), []);

  const until = [held.swaps.length ? held.validUntil : null, offer?.validUntil ?? null].filter((at): at is number => at !== null);
  const next = until.length ? Math.min(...until) : null;
  useEffect(() => {
    if (next === null) return;
    let id = 0;
    const expire = () => {
      if (now() < next) { window.clearTimeout(id); id = window.setTimeout(expire, next - now()); return; }
      clearRef.current(heldRef.current.swaps.length ? SWAPS_CLEARED : null);
    };
    id = window.setTimeout(expire, Math.max(0, next - now()));
    document.addEventListener("visibilitychange", expire);
    return () => { window.clearTimeout(id); document.removeEventListener("visibilitychange", expire); };
  }, [next, now]);

  const expiredNow = () => heldRef.current.swaps.length > 0 && lapsed(heldRef.current.validUntil, now())
    ? (clearAll(SWAPS_CLEARED), true) : false;
  const usable = (k: CheckedSwaps) => k.swaps.every((s) => newest(s.token)) && !localAvoidMark(k.swaps) && !lapsed(k.validUntil, now());

  async function applyRecheck(set: readonly AppliedSwap[], clearOffer: boolean): Promise<{ version: number; cleared: boolean } | null> {
    const mine = ++gen.current; const acct = currentAccountOrNull();
    const kept = acct ? await recheckSwaps(acct, recipe, set, deps) : null;
    if (mine !== gen.current) return null;
    if (!kept || !usable(kept)) { clearAll(SWAPS_CLEARED); return { version: -1, cleared: true }; }
    const version = heldRef.current.version + 1;
    setHeld({ swaps: kept.swaps, validUntil: kept.validUntil, version });
    if (clearOffer) { setOffer(null); setPicking(null); setNotice(null); }
    return { version, cleared: false };
  }
  async function ask(seq: number) {
    if (expiredNow()) return;
    const mine = ++gen.current; const acct = currentAccountOrNull();
    setOffer({ seq, candidates: null, validUntil: null }); setNotice(null);
    const read = acct ? await currentSwapOffer(acct, recipe, seq, heldRef.current.swaps, deps) : null;
    if (mine !== gen.current) return;
    const got = read && newest(read.token) ? read : null;
    if (!got && heldRef.current.swaps.length) { clearAll(SWAPS_CLEARED); return; }
    setOffer({ seq, candidates: (got?.candidates ?? []).filter((c) => !localAvoidMark([c])),
      validUntil: got?.validUntil ?? null, token: got?.token });
  }
  async function pick(c: SwapCandidate, seq: number) {
    if (expiredNow()) return;
    setPicking(seq);
    await applyRecheck([...heldRef.current.swaps.filter((s) => s.seq !== seq), { seq, ...c }], true);
  }
  const recheck = () => !heldRef.current.swaps.length ? Promise.resolve(null)
    : expiredNow() ? Promise.resolve({ version: -1, cleared: true }) : applyRecheck(heldRef.current.swaps, false);

  return { swaps: held.swaps, version: held.version, offer, picking, notice, ask, pick, recheck,
    reset: () => clearAll(null), cleared: () => clearAll(SWAPS_CLEARED), close: () => setOffer(null) };
}

export function SwapSection({ item, state }: { item: RecipeIngredient; state: RecipeSwaps }) {
  if (item.grams === null) return null;
  const offer = state.offer?.seq === item.seq ? state.offer : null;
  const swapped = state.swaps.find((s) => s.seq === item.seq);
  const pending = (offer ? offer.candidates === null : state.picking === item.seq) ? "pending" : undefined;
  return <div className="flex w-full flex-col gap-2">
    <div className="flex flex-wrap items-center gap-2">
      <Button size="sm" variant="secondary" status={pending} disabled={state.picking !== null}
        onClick={() => void state.ask(item.seq)}>{`Swap ${swapped?.name ?? item.name}`}</Button>
      <span className="text-tiny text-muted">Same weight, macros recalculated.</span>
    </div>
    {offer?.candidates && (!offer.candidates.length ? <p role="status" className="m-0 text-tiny text-muted">{NO_SWAP}</p>
      : <ul aria-label={`Swaps for ${item.name}`} className="m-0 flex list-none flex-wrap gap-2 p-0">{offer.candidates.map((c) => (
        <li key={c.foodRefId}><Button size="sm" variant="outline" disabled={state.picking !== null}
          status={state.picking === item.seq ? "pending" : undefined}
          onClick={() => void state.pick(c, item.seq)}>{`Use ${c.name}`}</Button></li>
      ))}</ul>)}
  </div>;
}

export function SwapFooter({ state }: { state: RecipeSwaps }) {
  if (!state.swaps.length && !state.notice) return null;
  return <div className="flex flex-wrap items-center gap-2 pt-1">
    {state.notice && <p role="status" className="m-0 text-caption text-graphite">{state.notice}</p>}
    {state.swaps.length > 0 && <>
      <span className="text-tiny text-muted">{state.swaps.length} swapped. Macros are estimated. Nothing is saved.</span>
      <Button size="sm" variant="ghost" onClick={state.reset}>Reset swaps</Button></>}
  </div>;
}
