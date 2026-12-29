/** Deterministic ingredient swap ranking over D4-admitted foods only; never uses Jev. */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { sameRulesToken, type RulesToken } from "@/lib/foods/world/freshness";
import { loadSubstituteGraph } from "@/lib/foods/universe/artifacts";
import type { SubstituteGraph } from "@/lib/foods/universe/substitutes";
import { checkPlateRules, type PlateFoodEvidence } from "@/lib/policy/plate-rules";
import type { PolicyPreferenceFlag } from "@/lib/policy/facet-rules";
import { getCatalogRecipe } from "@/lib/recipe-catalog/repository";
import type { CatalogRecipe } from "@/lib/recipe-catalog/types";
import { linePerGram, mainMacro, MAX_SWAP_CANDIDATES, perGramFrom, type PerGram, type SwapAnswer, type SwapCandidate,
  type SwapRequest } from "@/lib/recipes/swap-contract";
import { HttpError } from "@/lib/server/auth";
import { candidateFoods, type AdmittedFact } from "@/lib/server/candidate-foods";
import { readRulesToken } from "@/lib/server/rules-clock";
import { readSwapFoods, type SwapFood } from "@/lib/server/swap-evidence";

export type SwapDeps = {
  readRecipe?: (client: SupabaseClient, id: string) => Promise<CatalogRecipe | null>;
  admit?: typeof candidateFoods;
  graph?: () => SubstituteGraph | null;
};

export type RankSwapInput = {
  own: Omit<PerGram, "kcal">;
  lineRefId: string | null;
  lineFood: SwapFood | undefined;
  /** What the other lines are now. None of these is offered. */
  taken?: readonly { refId: string | null; food: SwapFood | undefined }[];
  others: readonly PlateFoodEvidence[];
  facts: readonly AdmittedFact[];
  refFoods: ReadonlyMap<string, SwapFood>;
  flags: readonly PolicyPreferenceFlag[];
  token: RulesToken;
  graph?: SubstituteGraph | null;
  limit?: number;
};

/** Carries admission 409/503 responses to the route intact. */
export class SwapRefusal extends Error {
  constructor(readonly status: 409 | 503, readonly answer: SwapAnswer) { super(answer.reason); }
}

let graphCache: { graph: SubstituteGraph | null } | null = null;
const defaultGraph = () => (graphCache ??= { graph: loadSubstituteGraph() }).graph;
const none = (reason: string, token: RulesToken | null = null): SwapAnswer => ({ candidates: [], token, reason });

/** Ranks admitted candidates by main-macro match, kosher plate check, graph strength, macro distance, then name. */
export function rankSwapCandidates(input: RankSwapInput): SwapCandidate[] {
  const target = mainMacro(input.own);
  if (!target) return [];
  const graph = input.graph === undefined ? defaultGraph() : input.graph;
  const lineKey = input.lineFood?.graphKey ?? null;
  const used = [{ refId: input.lineRefId, food: input.lineFood }, ...(input.taken ?? [])];
  const ranked = input.facts.flatMap((fact) => {
    const food = input.refFoods.get(fact.refId);
    const same = used.some((line) => fact.refId === line.refId
      || (!!food?.identity && food.identity === line.food?.identity)
      || (!!food?.graphKey && food.graphKey === line.food?.graphKey));
    if (!fact.name || !fact.nutrition || !food || same) return [];
    const perGram = perGramFrom(fact.nutrition);
    if (mainMacro(perGram) !== target || !checkPlateRules(input.flags, [...input.others, food.plate]).ok) return [];
    const strength = graph && lineKey && food.graphKey
      ? graph.edges.find((row) => row.from === lineKey && row.to === food.graphKey)?.sub ?? null
      : null;
    const distance = Math.abs(perGram.protein - input.own.protein)
      + Math.abs(perGram.carbs - input.own.carbs) + Math.abs(perGram.fat - input.own.fat);
    return [{ candidate: { foodRefId: fact.refId, name: fact.name, perGram, token: input.token }, strength, distance }];
  });
  ranked.sort((a, b) => (b.strength ?? -1) - (a.strength ?? -1) || a.distance - b.distance
    || a.candidate.name.localeCompare(b.candidate.name));
  return ranked.slice(0, input.limit ?? MAX_SWAP_CANDIDATES).map((row) => row.candidate);
}

export async function swapCandidates(
  client: SupabaseClient, userId: string, recipeId: string, body: SwapRequest, deps: SwapDeps = {},
): Promise<SwapAnswer> {
  const recipe = await (deps.readRecipe ?? getCatalogRecipe)(client, recipeId);
  if (!recipe) throw new HttpError(404, "not_found", "Recipe not found.");
  if (recipe.revisionId !== body.revisionId) return none("revision_changed");
  const line = recipe.ingredients.find((item) => item.seq === body.seq);
  if (!line) return none("no_line");
  const own = linePerGram(line);
  if (!own || !mainMacro(own)) return none("nutrition_unknown");
  const applied = body.applied.filter((swap) => swap.seq !== body.seq);
  if (applied.some((swap) => !recipe.ingredients.some((item) => item.seq === swap.seq))) return none("no_line");

  let admission: Awaited<ReturnType<typeof candidateFoods>>;
  try { admission = await (deps.admit ?? candidateFoods)(client, userId); }
  catch (error) {
    if (error instanceof HttpError && (error.status === 409 || error.status === 503)) {
      throw new SwapRefusal(error.status, none(error.code));
    }
    throw new SwapRefusal(503, none("admission_unavailable"));
  }
  const admitted = new Set(admission.admittedRefIds);
  if (applied.some((swap) => !admitted.has(swap.foodRefId))) return none("swap_not_admitted", admission.token);
  const facts = (admission.admittedFacts ?? []).filter((fact) => admitted.has(fact.refId));
  if (!admission.flags) throw new SwapRefusal(503, none("admission_unavailable"));
  let foods: Awaited<ReturnType<typeof readSwapFoods>>;
  try {
    foods = await readSwapFoods(client, recipe.ingredients, facts);
    // Re-check rules token after reading evidence so stale rules offer nothing.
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
  const taken = recipe.ingredients.filter((item) => item.seq !== body.seq).map((item) => {
    const ref = swappedTo.get(item.seq);
    return { refId: ref ?? item.foodRefId ?? null, food: ref ? foods.refs.get(ref) : foods.lines.get(item.seq) };
  });
  const others = taken.map(({ food }) => food?.plate ?? ({ meat: "unknown", dairy: "unknown" } as const));
  const candidates = rankSwapCandidates({
    own, lineRefId: line.foodRefId ?? null, lineFood: foods.lines.get(line.seq), taken, others, facts,
    refFoods: foods.refs, flags: admission.flags, token: admission.token,
    graph: (deps.graph ?? defaultGraph)(), limit: MAX_SWAP_CANDIDATES,
  });
  return { candidates, token: admission.token };
}
