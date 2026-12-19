import type { Questions } from "@/lib/ai/typesafe";
import { facetEvalQuestions, facetEvalState, type FacetEvalCase } from "@/lib/foods/facet-eval-questions";
import { batchByTokens, estimateTokens, sha256 } from "../_shared";
import { BATCH_TOKEN_LIMIT, evaluatedCases, MODEL_ALIAS,
  type Batch, type BatchKind, type EvalCase, type Split } from "./types";

export const productionState = (item: EvalCase, kind: BatchKind): FacetEvalCase => facetEvalState(item, kind);

export function makePayload(items: EvalCase[], kind: BatchKind): {
  state: Batch["state"]; questions: Questions; input: string;
} {
  const state = { cases: Object.fromEntries(items.map((i) => [i.id, productionState(i, kind)])) };
  const questions = facetEvalQuestions(items, kind);
  return { state, questions, input: JSON.stringify({ state, model: MODEL_ALIAS, questions }) };
}

export const caseHash = (item: EvalCase, kind: BatchKind): string => sha256(makePayload([item], kind).input);

function buildKind(cases: EvalCase[], split: Split, kind: BatchKind): Batch[] {
  return batchByTokens(cases, BATCH_TOKEN_LIMIT, (trial) => estimateTokens(makePayload(trial, kind).input),
    (item) => new Error(`Case ${item.id} exceeds the 16k-token batch limit`)).map((group) => {
    const payload = makePayload(group, kind);
    for (const item of group) for (const v of Object.values(item.privacyCanary ?? {})) {
      if (payload.input.includes(v)) throw new Error(`Privacy canary escaped into Jev state for ${item.id}`);
    }
    return { split, kind, cases: group, ...payload, estimatedTokens: estimateTokens(payload.input) };
  });
}

export async function batchesFor(cases: EvalCase[], split: Split): Promise<Batch[]> {
  const eligible = evaluatedCases(cases);
  return [...buildKind(eligible, split, "facets"), ...buildKind(eligible.filter((i) => i.portion), split, "portion")];
}
