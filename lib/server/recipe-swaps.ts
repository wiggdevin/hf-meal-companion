/**
 * Ingredient swap candidates (Phase 20 2a R6, D11). Only foods the D4 admission let in are
 * offered: `candidateFoods` runs first, and nothing here adds a food it did not admit. Then, in
 * order:
 *
 *   1. Read the kosher flag and each admitted ref's facts, AFTER admission, and re-read the rules
 *      token: if it moved, nothing is offered (a flag read under newer rules is never stamped with
 *      the older token).
 *   2. Keep refs with usable nutrition whose main macro (by energy share) is the line's own, not the
 *      line's own food. Every swap already applied must itself be admitted.
 *   3. The whole dish under the plate rule (`checkPlateRules`, kosher meat with dairy): the
 *      candidate with the recipe's other lines and every applied swap. Anything not `ok`, `unproven`
 *      included, is withheld. Evidence is deterministic (names), never Jev.
 *   4. Order by substitute-graph strength when both keys are graph nodes, then macro closeness per
 *      gram, then name. At most six.
 *
 * Any failed read, a 409 or a 503 answers `{ candidates: [], reason }`.
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { sameRulesToken, type RulesToken } from "@/lib/foods/world/freshness";
import { ownPlateEvidence } from "@/lib/foods/world/plate-evidence";
import { loadSubstituteGraph } from "@/lib/foods/universe/artifacts";
import type { SubstituteGraph } from "@/lib/foods/universe/substitutes";
import { normalizePreferenceFlags } from "@/lib/profile/onboarding-state";
import { checkPlateRules } from "@/lib/policy/plate-rules";
import { getCatalogRecipe } from "@/lib/recipe-catalog/repository";
import type { CatalogRecipe } from "@/lib/recipe-catalog/types";
import {
  linePerGram, mainMacro, MAX_SWAP_CANDIDATES, perGramFrom, type SwapAnswer, type SwapCandidate, type SwapRequest,
} from "@/lib/recipes/swap-contract";
import { HttpError } from "@/lib/server/auth";
import { candidateFoods, readRefFacts } from "@/lib/server/candidate-foods";
import { readRulesToken } from "@/lib/server/rules-clock";

export type SwapDeps = {
  readRecipe?: (client: SupabaseClient, id: string) => Promise<CatalogRecipe | null>;
  admit?: typeof candidateFoods;
  graph?: () => SubstituteGraph | null;
};

let graphCache: { graph: SubstituteGraph | null } | null = null;
const defaultGraph = () => (graphCache ??= { graph: loadSubstituteGraph() }).graph;

const none = (reason: string, token: RulesToken | null = null): SwapAnswer => ({ candidates: [], token, reason });

async function readFlags(client: SupabaseClient, userId: string) {
  const { data, error } = await client.from("user_settings").select("diet_prefs").eq("user_id", userId).maybeSingle();
  if (error) throw error;
  const flags = (data as { diet_prefs?: { flags?: unknown } | null } | null)?.diet_prefs?.flags;
  return normalizePreferenceFlags(Array.isArray(flags) ? flags.filter((f): f is string => typeof f === "string") : []);
}

function graphStrength(graph: SubstituteGraph | null, from: string | null, to: string): number | null {
  if (!graph || !from) return null;
  const edge = graph.edges.find((row) => row.from === from && row.to === to);
  return edge ? edge.sub : null;
}

export async function swapCandidates(client: SupabaseClient, userId: string, recipeId: string,
  body: SwapRequest, deps: SwapDeps = {}): Promise<SwapAnswer> {
  const recipe = await (deps.readRecipe ?? getCatalogRecipe)(client, recipeId);
  if (!recipe) throw new HttpError(404, "not_found", "Recipe not found.");
  if (recipe.revisionId !== body.revisionId) return none("revision_changed");
  const line = recipe.ingredients.find((item) => item.seq === body.seq);
  if (!line) return none("no_line");
  const own = linePerGram(line);
  const target = own ? mainMacro(own) : null;
  if (!own || !target) return none("nutrition_unknown");
  const applied = body.applied.filter((swap) => swap.seq !== body.seq);
  if (applied.some((swap) => !recipe.ingredients.some((item) => item.seq === swap.seq))) return none("no_line");

  let admission: Awaited<ReturnType<typeof candidateFoods>>;
  try {
    admission = await (deps.admit ?? candidateFoods)(client, userId);
  } catch (error) {
    if (error instanceof HttpError && (error.status === 409 || error.status === 503)) return none(error.code);
    return none("admission_unavailable");
  }
  const admitted = new Set(admission.admittedRefIds);
  if (applied.some((swap) => !admitted.has(swap.foodRefId))) return none("swap_not_admitted", admission.token);
  let flags: Awaited<ReturnType<typeof readFlags>>;
  let facts: Awaited<ReturnType<typeof readRefFacts>>;
  try {
    [flags, facts] = await Promise.all([readFlags(client, userId), readRefFacts(client, userId, admission.admittedRefIds)]);
    if (!sameRulesToken(await readRulesToken(client, userId), admission.token)) return none("rules_changed");
  } catch {
    return none("admission_unavailable");
  }
  const byRef = new Map(facts.map((fact) => [fact.refId, fact]));
  const swapped = new Map(applied.map((swap) => [swap.seq, byRef.get(swap.foodRefId)?.name ?? null]));
  if ([...swapped.values()].some((name) => !name)) return none("swap_not_admitted", admission.token);
  const others = recipe.ingredients.filter((item) => item.seq !== body.seq)
    .map((item) => ownPlateEvidence(swapped.get(item.seq) ?? item.name));
  const graph = (deps.graph ?? defaultGraph)();
  const from = line.foodDbId ?? line.foodRefId;
  const ranked = facts.flatMap((fact) => {
    if (!fact.name || !fact.nutrition || fact.refId === line.foodRefId) return [];
    const perGram = perGramFrom(fact.nutrition);
    if (mainMacro(perGram) !== target) return [];
    if (!checkPlateRules(flags, [...others, ownPlateEvidence(fact.name)]).ok) return [];
    const distance = Math.abs(perGram.protein - own.protein) + Math.abs(perGram.carbs - own.carbs)
      + Math.abs(perGram.fat - own.fat);
    const candidate: SwapCandidate = { foodRefId: fact.refId, name: fact.name, perGram, token: admission.token };
    return [{ candidate, strength: graphStrength(graph, from, fact.refId), distance }];
  });
  ranked.sort((a, b) => (b.strength ?? -1) - (a.strength ?? -1) || a.distance - b.distance
    || a.candidate.name.localeCompare(b.candidate.name));
  return { candidates: ranked.slice(0, MAX_SWAP_CANDIDATES).map((row) => row.candidate), token: admission.token };
}
