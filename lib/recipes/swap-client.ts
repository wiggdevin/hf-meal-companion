"use client";
import { accountFetch, accountJson, isCurrent, type AccountHandle } from "@/lib/device/account";
import { parseRulesToken, sameRulesToken, type RulesToken } from "@/lib/foods/world/freshness";
import { noteRulesToken } from "@/lib/foods/rules-epoch";
import { readRulesState, type RulesState } from "@/lib/foods/world/rules-version-client";
import type { AppliedSwap, PerGram, SwapCandidate } from "@/lib/recipes/swap-contract";
import { finite } from "@/lib/shopping/shared";

export type SwapRecipe = { recipeId: string; revisionId: string };
type Answer = { token: RulesToken | null; candidates: SwapCandidate[] };
export type SwapClientDeps = {
  fetchImpl?: typeof fetch; readToken?: (account: AccountHandle) => Promise<RulesToken | null>;
  readState?: (account: AccountHandle) => Promise<RulesState | null>; now?: () => number;
};
export type SwapOffer = { candidates: SwapCandidate[]; token: RulesToken; validUntil: number | null };
export type CheckedSwaps = { swaps: AppliedSwap[]; validUntil: number | null };

const parsePerGram = (raw: unknown): PerGram | null => {
  const v = raw as Partial<PerGram> | null;
  return v && finite(v.protein) && finite(v.carbs) && finite(v.fat) && finite(v.kcal) ? { protein: v.protein, carbs: v.carbs, fat: v.fat, kcal: v.kcal } : null;
};
export function parseSwapAnswer(raw: unknown): Answer | null {
  if (!raw || typeof raw !== "object") return null;
  const body = raw as { token?: unknown; candidates?: unknown };
  if (!Array.isArray(body.candidates)) return null;
  const candidates = body.candidates.flatMap((row): SwapCandidate[] => {
    const it = row as { foodRefId?: unknown; name?: unknown; perGram?: unknown; token?: unknown } | null;
    const perGram = it ? parsePerGram(it.perGram) : null;
    const token = it ? parseRulesToken(it.token) : null;
    return it && typeof it.foodRefId === "string" && typeof it.name === "string" && perGram && token ? [{ foodRefId: it.foodRefId, name: it.name, perGram, token }] : [];
  });
  return { token: parseRulesToken(body.token), candidates };
}
async function askRoute(account: AccountHandle, recipe: SwapRecipe, seq: number, applied: readonly AppliedSwap[], deps: SwapClientDeps): Promise<Answer> {
  const res = await accountFetch(account, `/api/recipes/${encodeURIComponent(recipe.recipeId)}/swaps`, {
    method: "POST", cache: "no-store", headers: { "content-type": "application/json" },
    body: JSON.stringify({ revisionId: recipe.revisionId, seq, applied: applied.map((s) => ({ seq: s.seq, foodRefId: s.foodRefId })) }),
  }, { budget: "search", ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}) });
  if (!res.ok) throw new Error(`swaps ${res.status}`);
  const answer = parseSwapAnswer(await accountJson<unknown>(account, res));
  if (!answer) throw new Error("swaps malformed");
  if (answer.token) noteRulesToken(answer.token, account.userId);
  return answer;
}
async function readState(account: AccountHandle, deps: SwapClientDeps): Promise<RulesState | null> {
  if (!deps.readState && !deps.readToken) return readRulesState(account);
  const state = deps.readState ? await deps.readState(account) : await deps.readToken!(account).then((t) => t ? { token: t, world: null, ruleBoundaryAt: null } : null);
  if (state) noteRulesToken(state.token, account.userId);
  return state;
}
export async function currentSwapOffer(account: AccountHandle, recipe: SwapRecipe, seq: number, applied: readonly AppliedSwap[], deps: SwapClientDeps = {}): Promise<SwapOffer | null> {
  try {
    const before = await readState(account, deps);
    if (!before || before.ruleBoundaryAt === undefined) return null;
    const answer = await askRoute(account, recipe, seq, applied, deps);
    const after = await readState(account, deps);
    if (!after || !isCurrent(account) || !answer.token || !sameRulesToken(answer.token, before.token) || !sameRulesToken(after.token, before.token)) return null;
    const bounds = [before.ruleBoundaryAt, after.ruleBoundaryAt].filter((at): at is number => typeof at === "number");
    const validUntil = bounds.length ? Math.min(...bounds) : null;
    if (validUntil !== null && (deps.now ?? Date.now)() >= validUntil) return null;
    return { token: answer.token, validUntil, candidates: answer.candidates.filter((c) => sameRulesToken(c.token, answer.token!)) };
  } catch { return null; }
}
export const currentSwapCandidates = async (account: AccountHandle, recipe: SwapRecipe, seq: number, applied: readonly AppliedSwap[], deps: SwapClientDeps = {}) =>
  (await currentSwapOffer(account, recipe, seq, applied, deps))?.candidates ?? [];
export async function recheckSwaps(account: AccountHandle, recipe: SwapRecipe, swaps: readonly AppliedSwap[], deps: SwapClientDeps = {}): Promise<CheckedSwaps | null> {
  const base = swaps[0]?.token;
  if (!base || swaps.some((s) => !sameRulesToken(s.token, base))) return null;
  const kept: AppliedSwap[] = []; let validUntil: number | null = null;
  for (const swap of swaps) {
    const offer = await currentSwapOffer(account, recipe, swap.seq, swaps, deps);
    const again = offer?.candidates.find((c) => c.foodRefId === swap.foodRefId);
    if (!offer || !again || !sameRulesToken(offer.token, base)) return null;
    if (offer.validUntil !== null) validUntil = validUntil === null ? offer.validUntil : Math.min(validUntil, offer.validUntil);
    kept.push({ seq: swap.seq, ...again });
  }
  return isCurrent(account) ? { swaps: kept, validUntil } : null;
}
