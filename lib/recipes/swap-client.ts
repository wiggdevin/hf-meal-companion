"use client";
/**
 * The recipe view's side of the ingredient swap (Phase 20 2a R6, D11). An offer counts only when the
 * server's rules token read before the request, the route's answer and the token read after it are
 * one and the same, and the server named its next rule boundary; the offer then lasts until that
 * boundary (a dated rule can open or close without a token change). Every token seen here is reported
 * at once (`noteRulesToken`); the caller applies an answer only while its token is still the newest this
 * phone knows (JA-014, `useRecipeSwaps`). A pick is kept only when a
 * re-check of the whole swap set returns every swapped food again under the token the set was made
 * under. Anything else (offline, a failed read, a moved token, the account gone) offers or keeps none.
 */
import { accountFetch, accountJson, isCurrent, type AccountHandle } from "@/lib/device/account";
import { parseRulesToken, sameRulesToken, type RulesToken } from "@/lib/foods/world/freshness";
import { noteRulesToken } from "@/lib/foods/rules-epoch";
import { readRulesState, type RulesState } from "@/lib/foods/world/rules-version-client";
import type { AppliedSwap, PerGram, SwapCandidate } from "@/lib/recipes/swap-contract";

export type SwapRecipe = { recipeId: string; revisionId: string };
type Answer = { token: RulesToken | null; candidates: SwapCandidate[] };

export type SwapClientDeps = {
  fetchImpl?: typeof fetch;
  /** The server's rules state; tests may give the token alone (then no boundary is set). */
  readToken?: (account: AccountHandle) => Promise<RulesToken | null>;
  readState?: (account: AccountHandle) => Promise<RulesState | null>;
  now?: () => number;
};

/** One line's offer: candidates under `token`, usable until `validUntil` (ms; null = no boundary). */
export type SwapOffer = { candidates: SwapCandidate[]; token: RulesToken; validUntil: number | null };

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
  // News before the next read, which may fail: a recipe verdict older than it must not stand.
  if (answer.token) noteRulesToken(answer.token, account.userId);
  return answer;
}

async function readState(account: AccountHandle, deps: SwapClientDeps): Promise<RulesState | null> {
  if (!deps.readState && !deps.readToken) return readRulesState(account);
  const token = deps.readState ? null : await deps.readToken!(account);
  const state = deps.readState ? await deps.readState(account)
    : token ? { token, world: null, ruleBoundaryAt: null } : null;
  if (state) noteRulesToken(state.token, account.userId);
  return state;
}

/**
 * One line's offer, or null when none may be used: the token before the request, the answer's and
 * the token after it must match, and the server must have named its next rule boundary (undefined
 * allows no hold, as for the eligible cache).
 */
export async function currentSwapOffer(account: AccountHandle, recipe: SwapRecipe, seq: number,
  applied: readonly AppliedSwap[], deps: SwapClientDeps = {}): Promise<SwapOffer | null> {
  try {
    const before = await readState(account, deps);
    if (!before || before.ruleBoundaryAt === undefined) return null;
    const answer = await askRoute(account, recipe, seq, applied, deps);
    const after = await readState(account, deps);
    if (!after || !isCurrent(account) || !answer.token || !sameRulesToken(answer.token, before.token)
      || !sameRulesToken(after.token, before.token)) return null;
    const boundary = [before.ruleBoundaryAt, after.ruleBoundaryAt]
      .filter((at): at is number => typeof at === "number");
    const validUntil = boundary.length ? Math.min(...boundary) : null;
    if (validUntil !== null && (deps.now ?? Date.now)() >= validUntil) return null;
    const token = answer.token;
    return { token, validUntil,
      candidates: answer.candidates.filter((candidate) => sameRulesToken(candidate.token, token)) };
  } catch {
    return null;
  }
}

/** Candidates for one line under a current token, else none. */
export async function currentSwapCandidates(account: AccountHandle, recipe: SwapRecipe, seq: number,
  applied: readonly AppliedSwap[], deps: SwapClientDeps = {}): Promise<SwapCandidate[]> {
  return (await currentSwapOffer(account, recipe, seq, applied, deps))?.candidates ?? [];
}

/** A re-checked set and the instant it lapses (the server's next rule boundary; null = none). */
export type CheckedSwaps = { swaps: AppliedSwap[]; validUntil: number | null };

/**
 * The D11 re-check: each swap in `swaps` is asked for again with the whole set applied. The set is
 * kept, with the fresh values, only when every swap in it carries one token and every swapped food
 * comes back under that same token; a moved token clears the set even when the foods return.
 * Otherwise null, and the caller clears every swap.
 */
export async function recheckSwaps(account: AccountHandle, recipe: SwapRecipe,
  swaps: readonly AppliedSwap[], deps: SwapClientDeps = {}): Promise<CheckedSwaps | null> {
  const base = swaps[0]?.token;
  if (!base || swaps.some((swap) => !sameRulesToken(swap.token, base))) return null;
  const kept: AppliedSwap[] = [];
  let validUntil: number | null = null;
  for (const swap of swaps) {
    const offer = await currentSwapOffer(account, recipe, swap.seq, swaps, deps);
    const again = offer?.candidates.find((candidate) => candidate.foodRefId === swap.foodRefId);
    if (!offer || !again || !sameRulesToken(offer.token, base)) return null;
    if (offer.validUntil !== null) validUntil = validUntil === null ? offer.validUntil : Math.min(validUntil, offer.validUntil);
    kept.push({ seq: swap.seq, ...again });
  }
  return isCurrent(account) ? { swaps: kept, validUntil } : null;
}
