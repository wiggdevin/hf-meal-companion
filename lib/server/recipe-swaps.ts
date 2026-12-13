/**
 * Ingredient swap candidates (Phase 20 2a R6, D11). Only foods the D4 admission let in are
 * offered: `candidateFoods` runs first, and nothing here adds a food it did not admit. Then, in
 * order:
 *
 *   1. Read each food's deterministic evidence and identity (lib/server/swap-evidence.ts), AFTER
 *      admission, and re-read the rules token: if it moved, nothing is offered. The kosher flag and
 *      the admitted refs' facts come from the admission itself.
 *   2. Keep refs with usable nutrition whose main macro (by energy share) is the line's own, never
 *      the line's own food (same catalog food, ref or bundled key). Every swap already applied must
 *      itself be admitted.
 *   3. The whole dish under the plate rule (`checkPlateRules`, kosher meat with dairy): the
 *      candidate with the recipe's other lines and every applied swap. Anything not `ok`, `unproven`
 *      included, is withheld. Evidence is deterministic, never Jev.
 *   4. Order by substitute-graph strength when both foods have a bundled key in the graph, then
 *      macro closeness per gram, then name. At most six.
 *
 * Any failed read answers `{ candidates: [], reason }`; a 409 or 503 from admission keeps its status
 * (`SwapRefusal`, which the route answers with that status).
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { sameRulesToken, type RulesToken } from "@/lib/foods/world/freshness";
import { loadSubstituteGraph } from "@/lib/foods/universe/artifacts";
import type { SubstituteGraph } from "@/lib/foods/universe/substitutes";
import { checkPlateRules, type PlateFoodEvidence } from "@/lib/policy/plate-rules";
import type { PolicyPreferenceFlag } from "@/lib/policy/facet-rules";
import { getCatalogRecipe } from "@/lib/recipe-catalog/repository";
import type { CatalogRecipe } from "@/lib/recipe-catalog/types";
import {
  linePerGram, mainMacro, MAX_SWAP_CANDIDATES, perGramFrom, type PerGram, type SwapAnswer, type SwapCandidate, type SwapRequest,
} from "@/lib/recipes/swap-contract";
import { HttpError } from "@/lib/server/auth";
import { candidateFoods, type AdmittedFact } from "@/lib/server/candidate-foods";
import { readRulesToken } from "@/lib/server/rules-clock";
import { readSwapFoods, type SwapFood } from "@/lib/server/swap-evidence";

export type SwapDeps = {
  readRecipe?: (client: SupabaseClient, id: string) => Promise<CatalogRecipe | null>;
  admit?: typeof candidateFoods;
  graph?: () => SubstituteGraph | null;
};

let graphCache: { graph: SubstituteGraph | null } | null = null;
const defaultGraph = () => (graphCache ??= { graph: loadSubstituteGraph() }).graph;

const none = (reason: string, token: RulesToken | null = null): SwapAnswer => ({ candidates: [], token, reason });

/** A 409 or 503 from admission: the route answers `answer` with `status` (D11). */
export class SwapRefusal extends Error {
  constructor(readonly status: 409 | 503, readonly answer: SwapAnswer) { super(answer.reason); }
}

function graphStrength(graph: SubstituteGraph | null, from: string | null, to: string | null): number | null {
  if (!graph || !from || !to) return null;
  const edge = graph.edges.find((row) => row.from === from && row.to === to);
  return edge ? edge.sub : null;
}

export type RankSwapInput = {
  own: Omit<PerGram, "kcal">;
  lineRefId: string | null;
  lineFood: SwapFood | undefined;
  others: readonly PlateFoodEvidence[];
  facts: readonly AdmittedFact[];
  refFoods: ReadonlyMap<string, SwapFood>;
  flags: readonly PolicyPreferenceFlag[];
  token: RulesToken;
  graph?: SubstituteGraph | null;
  limit?: number;
};

/**
 * Shared deterministic swap ranking (Phase 20 2a R6, D11): main-macro match, kosher plate check,
 * substitute-graph strength, then macro closeness per gram, then name. Reused by recipe swaps
 * and community meal adaptation so neither invents a second ranking.
 */
export function rankSwapCandidates(input: RankSwapInput): SwapCandidate[] {
  const target = mainMacro(input.own);
  if (!target) return [];
  const graph = input.graph === undefined ? defaultGraph() : input.graph;
  const sameFood = (refId: string) => {
    const food = input.refFoods.get(refId);
    return refId === input.lineRefId
      || (!!food?.identity && food.identity === input.lineFood?.identity)
      || (!!food?.graphKey && food.graphKey === input.lineFood?.graphKey);
  };
  const ranked = input.facts.flatMap((fact) => {
    const food = input.refFoods.get(fact.refId);
    if (!fact.name || !fact.nutrition || !food || sameFood(fact.refId)) return [];
    const perGram = perGramFrom(fact.nutrition);
    if (mainMacro(perGram) !== target) return [];
    if (!checkPlateRules(input.flags, [...input.others, food.plate]).ok) return [];
    const distance = Math.abs(perGram.protein - input.own.protein) + Math.abs(perGram.carbs - input.own.carbs)
      + Math.abs(perGram.fat - input.own.fat);
    const candidate: SwapCandidate = { foodRefId: fact.refId, name: fact.name, perGram, token: input.token };
    return [{ candidate, strength: graphStrength(graph, input.lineFood?.graphKey ?? null, food.graphKey), distance }];
  });
  ranked.sort((a, b) => (b.strength ?? -1) - (a.strength ?? -1) || a.distance - b.distance
    || a.candidate.name.localeCompare(b.candidate.name));
  return ranked.slice(0, input.limit ?? MAX_SWAP_CANDIDATES).map((row) => row.candidate);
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
    if (error instanceof HttpError && (error.status === 409 || error.status === 503)) {
      throw new SwapRefusal(error.status, none(error.code));
    }
    throw new SwapRefusal(503, none("admission_unavailable"));
  }
  const admitted = new Set(admission.admittedRefIds);
  if (applied.some((swap) => !admitted.has(swap.foodRefId))) return none("swap_not_admitted", admission.token);
  const flags = admission.flags;
  const facts = (admission.admittedFacts ?? []).filter((fact) => admitted.has(fact.refId));
  if (!flags) throw new SwapRefusal(503, none("admission_unavailable"));
  let foods: Awaited<ReturnType<typeof readSwapFoods>>;
  try {
    foods = await readSwapFoods(client, recipe.ingredients, facts);
    if (!sameRulesToken(await readRulesToken(client, userId), admission.token)) {
      throw new SwapRefusal(409, none("rules_changed"));
    }
  } catch (error) {
    if (error instanceof SwapRefusal) throw error;
    throw new SwapRefusal(503, none("admission_unavailable"));
  }
  const byRef = new Map(facts.map((fact) => [fact.refId, fact]));
  if (applied.some((swap) => !byRef.get(swap.foodRefId)?.name)) return none("swap_not_admitted", admission.token);
  const swappedTo = new Map(applied.map((swap) => [swap.seq, swap.foodRefId]));
  const others = recipe.ingredients.filter((item) => item.seq !== body.seq).map((item) => {
    const ref = swappedTo.get(item.seq);
    return (ref ? foods.refs.get(ref) : foods.lines.get(item.seq))?.plate ?? { meat: "unknown", dairy: "unknown" } as const;
  });
  const graph = (deps.graph ?? defaultGraph)();
  const candidates = rankSwapCandidates({
    own,
    lineRefId: line.foodRefId ?? null,
    lineFood: foods.lines.get(line.seq),
    others,
    facts,
    refFoods: foods.refs,
    flags,
    token: admission.token,
    graph,
    limit: MAX_SWAP_CANDIDATES,
  });
  return { candidates, token: admission.token };
}
