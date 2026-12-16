"use client";

import type { RecipeCandidate, RecipeSearch } from "@/lib/recipe-catalog/types";
import { accountFetch, accountHandle, accountJson, assertCurrent } from "@/lib/device/account";
import { withRecipeRuleMark } from "@/lib/recipes/rule-mark-wire";
import { judgedRulesKey } from "@/lib/recipes/recipe-freshness";
import { formatUserError } from "@/lib/errors/user-message";

/** Transport is supplied by the route adapter so the hook never guesses a wire shape. */
export type RecipeSearchResponse = { recipes: RecipeCandidate[]; count: number; limitations: string[];
  /** The normalized diet flags each `recipes[].ruleMark` was judged under. */
  ruleFlags?: string[];
  /**
   * False when no recipe carries every searched word: `recipes` is the closest matches, not an
   * exact one ("No exact match, closest recipes"). Optional for a server or fixture that omits it.
   */
  exactMatch?: boolean };
export class RecipeSearchError extends Error {
  constructor(public readonly code: string, message: string) { super(message); this.name = "RecipeSearchError"; }
}
export type RecipeCatalogReader = (query: RecipeSearch, signal: AbortSignal) => Promise<RecipeSearchResponse>;
export type RecipeCatalogState = {
  recipes: RecipeCandidate[];
  limitations: string[];
  status: "idle" | "loading" | "ready" | "error";
  error: string | null;
  retry: () => void;
};

/** Authenticated route reads use the bound account and the existing search deadline. */
export const searchCatalogRecipes: RecipeCatalogReader = async (query, signal) => {
  if (query.excludedFoodRefIds?.length) {
    throw new Error("Ingredient exclusions are not supported by this recipe search yet.");
  }
  const h = accountHandle();
  const params = new URLSearchParams({ q: query.query });
  if (query.cuisine) params.set("cuisine", query.cuisine);
  if (query.maxMinutes !== undefined) params.set("maxMinutes", String(query.maxMinutes));
  if (query.effort) params.set("effort", query.effort);
  if (query.limit !== undefined) params.set("limit", String(query.limit));
  if (query.minProtein !== undefined) params.set("minProtein", String(query.minProtein));
  const res = await accountFetch(h, `/api/recipes?${params}`, { signal, cache: "no-store" }, { budget: "search" });
  if (!res.ok) {
    const body = await accountJson<{ error?: unknown; message?: unknown }>(h, res).catch(() => null);
    assertCurrent(h);
    const code = typeof body?.error === "string" ? body.error : "recipe_search_failed";
    const serverMsg = typeof body?.message === "string" && body.message !== "Something went wrong."
      ? body.message : null;
    const message = formatUserError({
      status: res.status,
      code,
      message: serverMsg,
      retryAfterHeader: res.headers.get("retry-after"),
      subject: "Recipe search",
      fallback: "Recipe search couldn't finish. Try again.",
    });
    throw new RecipeSearchError(code, message);
  }
  const body = await accountJson<RecipeSearchResponse>(h, res);
  // Each recipe's verdict under the current rules, parsed here so every surface reads one shape.
  // ...and the rules the server judged them under (its `ruleFlags`; a null fingerprint is unjudged).
  const ruleMarkRulesKey = judgedRulesKey(body);
  return Array.isArray(body?.recipes)
    ? { ...body, recipes: body.recipes.map((recipe) => ({ ...withRecipeRuleMark(recipe), ruleMarkRulesKey })) } : body;
};

/** A recipe detail read the server answered with an error status. 4xx other than 408/429 is its
 *  answer about that recipe; anything else (5xx, 408, 429, or no answer at all) is transient. */
export class RecipeReadError extends Error {
  constructor(message: string, readonly status: number) { super(message); this.name = "RecipeReadError"; }
  get transient(): boolean { return this.status >= 500 || this.status === 408 || this.status === 429; }
}

/** Whether a failed detail read may succeed if tried again (a network failure, a timeout, a 5xx). */
export function transientRecipeReadFailure(cause: unknown): boolean {
  return !(cause instanceof RecipeReadError) || cause.transient;
}

export async function getCatalogRecipe(recipeId: string, signal?: AbortSignal): Promise<RecipeCandidate> {
  const h = accountHandle();
  const res = await accountFetch(h, `/api/recipes/${encodeURIComponent(recipeId)}`,
    { signal, cache: "no-store" }, { budget: "search" });
  if (res.status === 410) throw new RecipeReadError("This recipe was withdrawn. Choose another for a new plan.", 410);
  if (!res.ok) {
    throw new RecipeReadError(
      formatUserError({
        status: res.status,
        retryAfterHeader: res.headers.get("retry-after"),
        subject: "This recipe",
        fallback: "This recipe couldn't load. Try again.",
      }),
      res.status,
    );
  }
  const body = await accountJson<RecipeCandidate & { ruleFlags?: unknown }>(h, res);
  return { ...withRecipeRuleMark(body), ruleMarkRulesKey: judgedRulesKey(body) };
}

/** A failed re-read of a recipe on screen: null when the server says it is gone; a failure that may
 *  pass throws, so the reader tries again. */
export function goneRecipe(cause: unknown): null {
  if (transientRecipeReadFailure(cause)) throw cause;
  return null;
}

export type CatalogFavoriteState = { favorite: boolean; revision: number };
export type CatalogFavoriteRow = { recipeId: string; name: string; revision: number;
  sort: number; withdrawn: boolean };
export async function listCatalogFavorites(): Promise<CatalogFavoriteRow[]> {
  const h = accountHandle();
  const res = await accountFetch(h, "/api/recipes/favorites", { cache: "no-store" }, { budget: "prefs" });
  if (!res.ok) {
    throw new Error(formatUserError({
      status: res.status,
      retryAfterHeader: res.headers.get("retry-after"),
      subject: "Favorites",
      fallback: "Favorites couldn't load. Try again.",
    }));
  }
  return (await accountJson<{ favorites: CatalogFavoriteRow[] }>(h, res)).favorites;
}
export async function getCatalogFavorite(recipeId: string): Promise<CatalogFavoriteState> {
  const h = accountHandle();
  const res = await accountFetch(h, `/api/recipes/${encodeURIComponent(recipeId)}/favorite`,
    { cache: "no-store" }, { budget: "prefs" });
  if (!res.ok) {
    throw new Error(formatUserError({
      status: res.status,
      retryAfterHeader: res.headers.get("retry-after"),
      subject: "Favorite recipe",
      fallback: "Favorite recipe couldn't load. Try again.",
    }));
  }
  return accountJson<CatalogFavoriteState>(h, res);
}
export async function setCatalogFavorite(recipeId: string, favorite: boolean,
  expectedRevision: number | null): Promise<CatalogFavoriteState> {
  const h = accountHandle();
  const res = await accountFetch(h, `/api/recipes/${encodeURIComponent(recipeId)}/favorite`, {
    method: "PUT", headers: { "content-type": "application/json" },
    body: JSON.stringify({ favorite, expectedRevision: expectedRevision === 0 ? null : expectedRevision,
      requestId: crypto.randomUUID() }),
  }, { budget: "prefs" });
  if (res.status === 409) throw new Error("Favorite changed elsewhere. Refresh and try again.");
  if (!res.ok) {
    throw new Error(formatUserError({
      status: res.status,
      retryAfterHeader: res.headers.get("retry-after"),
      subject: "Favorite",
      fallback: "Favorite couldn't save. Try again.",
    }));
  }
  return accountJson<CatalogFavoriteState>(h, res);
}
