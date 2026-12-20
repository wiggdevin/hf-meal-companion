"use client";
import type { RecipeCandidate, RecipeSearch } from "@/lib/recipe-catalog/types";
import { accountFetch, accountHandle, accountJson } from "@/lib/device/account";
import { withRecipeRuleMark } from "@/lib/recipes/rule-mark-wire";
import { judgedRulesKey } from "@/lib/recipes/recipe-freshness";
import { httpUserError, jsonInit, readBodyOrEmpty } from "@/lib/client-http";
export type RecipeSearchResponse = {
  recipes: RecipeCandidate[]; count: number; limitations: string[];
  ruleFlags?: string[]; exactMatch?: boolean;
};
export type RecipeCatalogReader = (query: RecipeSearch, signal: AbortSignal) => Promise<RecipeSearchResponse>;
export type CatalogFavoriteState = { favorite: boolean; revision: number };
export type CatalogFavoriteRow = { recipeId: string; name: string; revision: number; sort: number; withdrawn: boolean };
export class RecipeSearchError extends Error {
  constructor(public readonly code: string, message: string) { super(message); this.name = "RecipeSearchError"; }
}
export class RecipeReadError extends Error {
  constructor(message: string, readonly status: number) { super(message); this.name = "RecipeReadError"; }
  get transient(): boolean { return this.status >= 500 || this.status === 408 || this.status === 429; }
}
export const transientRecipeReadFailure = (cause: unknown): boolean => !(cause instanceof RecipeReadError) || cause.transient;
export function goneRecipe(cause: unknown): null {
  if (transientRecipeReadFailure(cause)) throw cause;
  return null;
}
export const searchCatalogRecipes: RecipeCatalogReader = async (query, signal) => {
  if (query.excludedFoodRefIds?.length) throw new Error("Ingredient exclusions are not supported by this recipe search yet.");
  const h = accountHandle();
  const params = new URLSearchParams({ q: query.query });
  for (const [k, v] of [["cuisine", query.cuisine], ["maxMinutes", query.maxMinutes], ["effort", query.effort],
    ["limit", query.limit], ["minProtein", query.minProtein]] as const) {
    if (v !== undefined && v !== "") params.set(k, String(v));
  }
  const res = await accountFetch(h, `/api/recipes?${params}`, { signal, cache: "no-store" }, { budget: "search" });
  if (!res.ok) {
    const body = await readBodyOrEmpty<{ error?: unknown; message?: unknown }>(h, res);
    const code = typeof body?.error === "string" ? body.error : "recipe_search_failed";
    const message = typeof body?.message === "string" && body.message !== "Something went wrong." ? body.message : null;
    throw new RecipeSearchError(code, httpUserError(res, "Recipe search", "Recipe search couldn't finish. Try again.", { code, message }));
  }
  const body = await accountJson<RecipeSearchResponse>(h, res);
  const ruleMarkRulesKey = judgedRulesKey(body);
  return Array.isArray(body?.recipes)
    ? { ...body, recipes: body.recipes.map((r) => ({ ...withRecipeRuleMark(r), ruleMarkRulesKey })) } : body;
};
export async function getCatalogRecipe(recipeId: string, signal?: AbortSignal): Promise<RecipeCandidate> {
  const h = accountHandle();
  const res = await accountFetch(h, `/api/recipes/${encodeURIComponent(recipeId)}`, { signal, cache: "no-store" }, { budget: "search" });
  if (res.status === 410) throw new RecipeReadError("This recipe was withdrawn. Choose another for a new plan.", 410);
  if (!res.ok) throw new RecipeReadError(httpUserError(res, "This recipe", "This recipe couldn't load. Try again."), res.status);
  const body = await accountJson<RecipeCandidate & { ruleFlags?: unknown }>(h, res);
  return { ...withRecipeRuleMark(body), ruleMarkRulesKey: judgedRulesKey(body) };
}
export async function listCatalogFavorites(): Promise<CatalogFavoriteRow[]> {
  const h = accountHandle();
  const res = await accountFetch(h, "/api/recipes/favorites", { cache: "no-store" }, { budget: "prefs" });
  if (!res.ok) throw new Error(httpUserError(res, "Favorites", "Favorites couldn't load. Try again."));
  return (await accountJson<{ favorites: CatalogFavoriteRow[] }>(h, res)).favorites;
}
export async function getCatalogFavorite(recipeId: string): Promise<CatalogFavoriteState> {
  const h = accountHandle();
  const res = await accountFetch(h, `/api/recipes/${encodeURIComponent(recipeId)}/favorite`, { cache: "no-store" }, { budget: "prefs" });
  if (!res.ok) throw new Error(httpUserError(res, "Favorite recipe", "Favorite recipe couldn't load. Try again."));
  return accountJson<CatalogFavoriteState>(h, res);
}
export async function setCatalogFavorite(
  recipeId: string, favorite: boolean, expectedRevision: number | null,
): Promise<CatalogFavoriteState> {
  const h = accountHandle();
  const res = await accountFetch(h, `/api/recipes/${encodeURIComponent(recipeId)}/favorite`,
    jsonInit("PUT", { favorite, expectedRevision: expectedRevision === 0 ? null : expectedRevision, requestId: crypto.randomUUID() }),
    { budget: "prefs" });
  if (res.status === 409) throw new Error("Favorite changed elsewhere. Refresh and try again.");
  if (!res.ok) throw new Error(httpUserError(res, "Favorite", "Favorite couldn't save. Try again."));
  return accountJson<CatalogFavoriteState>(h, res);
}
