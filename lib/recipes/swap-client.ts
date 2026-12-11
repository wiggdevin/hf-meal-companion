"use client";
/**
 * The recipe view's side of the ingredient swap (Phase 20 2a R6, D11). Candidates are shown only
 * when `freshAdmission` says the route answered under the server's current rules token; a pick is
 * kept only when a re-check of the whole swap set returns every swapped food again under one current
 * token. Anything else (offline, a failed read, a stale token, the account gone) offers or keeps none.
 */
import { accountFetch, accountJson, isCurrent, type AccountHandle } from "@/lib/device/account";
import { parseRulesToken, sameRulesToken, type RulesToken } from "@/lib/foods/world/freshness";
import { freshAdmission, readRulesState } from "@/lib/foods/world/rules-version-client";
import type { AppliedSwap, PerGram, SwapCandidate } from "@/lib/recipes/swap-contract";

export type SwapRecipe = { recipeId: string; revisionId: string };
type Answer = { token: RulesToken | null; candidates: SwapCandidate[] };

export type SwapClientDeps = {
  fetchImpl?: typeof fetch;
  readToken?: (account: AccountHandle) => Promise<RulesToken | null>;
};

const number = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

function parsePerGram(raw: unknown): PerGram | null {
  const value = raw as Partial<PerGram> | null;
  return value && number(value.protein) && number(value.carbs) && number(value.fat) && number(value.kcal)
    ? { protein: value.protein, carbs: value.carbs, fat: value.fat, kcal: value.kcal } : null;
}

/** The route's answer, every candidate checked at the boundary; a malformed one is dropped. */
export function parseSwapAnswer(raw: unknown): Answer | null {
  if (!raw || typeof raw !== "object") return null;
  const body = raw as { token?: unknown; candidates?: unknown };
  if (!Array.isArray(body.candidates)) return null;
  const candidates = body.candidates.flatMap((row): SwapCandidate[] => {
    if (!row || typeof row !== "object") return [];
    const item = row as { foodRefId?: unknown; name?: unknown; perGram?: unknown; token?: unknown };
    const perGram = parsePerGram(item.perGram);
    const token = parseRulesToken(item.token);
    return typeof item.foodRefId === "string" && typeof item.name === "string" && perGram && token
      ? [{ foodRefId: item.foodRefId, name: item.name, perGram, token }] : [];
  });
  return { token: parseRulesToken(body.token), candidates };
}

async function askRoute(account: AccountHandle, recipe: SwapRecipe, seq: number,
  applied: readonly AppliedSwap[], deps: SwapClientDeps): Promise<Answer> {
  const res = await accountFetch(account, `/api/recipes/${encodeURIComponent(recipe.recipeId)}/swaps`, {
    method: "POST", cache: "no-store", headers: { "content-type": "application/json" },
    body: JSON.stringify({ revisionId: recipe.revisionId, seq,
      applied: applied.map((swap) => ({ seq: swap.seq, foodRefId: swap.foodRefId })) }),
  }, { budget: "search", ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}) });
  if (!res.ok) throw new Error(`swaps ${res.status}`);
  const answer = parseSwapAnswer(await accountJson<unknown>(account, res));
  if (!answer) throw new Error("swaps malformed");
  return answer;
}

/** Candidates for one line under a current token, else none. */
export async function currentSwapCandidates(account: AccountHandle, recipe: SwapRecipe, seq: number,
  applied: readonly AppliedSwap[], deps: SwapClientDeps = {}): Promise<SwapCandidate[]> {
  const readToken = deps.readToken ?? (async (h: AccountHandle) => (await readRulesState(h))?.token ?? null);
  try {
    const answer = await freshAdmission<Answer>(null, { readToken: () => readToken(account),
      refetch: () => askRoute(account, recipe, seq, applied, deps) });
    if (!answer || !isCurrent(account)) return [];
    return answer.candidates.filter((candidate) => sameRulesToken(candidate.token, answer.token));
  } catch {
    return [];
  }
}

/**
 * The D11 re-check: each swap in `swaps` is asked for again with the whole set applied. The set is
 * kept, with the fresh values, only when every swapped food comes back under one current token;
 * otherwise null, and the caller clears every swap.
 */
export async function recheckSwaps(account: AccountHandle, recipe: SwapRecipe,
  swaps: readonly AppliedSwap[], deps: SwapClientDeps = {}): Promise<AppliedSwap[] | null> {
  const kept: AppliedSwap[] = [];
  for (const swap of swaps) {
    const candidates = await currentSwapCandidates(account, recipe, swap.seq, swaps, deps);
    const again = candidates.find((candidate) => candidate.foodRefId === swap.foodRefId);
    if (!again || (kept.length > 0 && !sameRulesToken(kept[0].token, again.token))) return null;
    kept.push({ seq: swap.seq, ...again });
  }
  return isCurrent(account) ? kept : null;
}
