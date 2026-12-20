import type { ChoiceAnswer, NoulAnswer, ScoreAnswer } from "@/lib/ai/typesafe";
import { readJson, writeJson } from "../_shared";
import { caseHash } from "./payload";
import { CACHE_PATH, costUsd, evaluatedCases, PORTION_LEVELS, RUBRIC_VERSION, SPEND_LIMIT_USD,
  type Batch, type CachedCase, type EvalCase, type JudgmentsCache, type Usage } from "./types";

type Envelope = { model: string; usage: { input_tokens: number; output_tokens: number };
  answers: Record<string, NoulAnswer | ScoreAnswer | ChoiceAnswer<Record<string, string>>> };

function validateCaseHashes(cache: JudgmentsCache, cases: readonly EvalCase[]): void {
  for (const item of evaluatedCases(cases)) {
    const cached = cache.cases[item.id];
    if (!cached) throw new Error(`Missing committed score for ${item.id}`);
    for (const kind of item.portion ? ["facets", "portion"] as const : ["facets"] as const) {
      if (cached.hashes[kind] !== caseHash(item, kind)) throw new Error(`Stale committed score for ${item.id} ${kind}`);
    }
  }
}
export function readCache(cases: readonly EvalCase[]): JudgmentsCache {
  const cache = readJson<JudgmentsCache>(CACHE_PATH);
  if (cache.version !== 1 || cache.rubricVersion !== RUBRIC_VERSION || !cache.model || !cache.cases) {
    throw new Error("Malformed committed Jev judgments cache");
  }
  validateCaseHashes(cache, cases);
  return cache;
}
async function callBatch(batch: Batch): Promise<Envelope> {
  const [{ systemOne }, { facetEvalPayload }] = await Promise.all([import("@/lib/ai/typesafe"), import("@/lib/ai/payloads")]);
  const orig = globalThis.fetch;
  let raw: unknown;
  globalThis.fetch = async (...args) => {
    const res = await orig(...args);
    if (res.ok && String(args[0]).includes("api.typesafe.ai/v1/systemone")) raw = await res.clone().json();
    return res;
  };
  try {
    const answers = await systemOne(facetEvalPayload({ kind: batch.kind, items: batch.cases }), { deadlineMs: 10_000 });
    if (!answers || !raw || typeof raw !== "object") throw new Error("Jev returned null");
    const env = raw as Envelope, rawK = Object.keys(env.answers ?? {}).sort(), valK = Object.keys(answers).sort();
    if (rawK.length !== valK.length || rawK.some((k, i) => k !== valK[i])) {
      throw new Error("Captured provider answer keys differ from validated wrapper answer keys");
    }
    return { ...env, answers };
  } finally { globalThis.fetch = orig; }
}
export async function refreshCache(batches: Batch[], cases: readonly EvalCase[]): Promise<{ cache: JudgmentsCache; usage: Usage }> {
  if (costUsd({ inputTokens: batches.reduce((s, b) => s + b.estimatedTokens, 0), outputTokens: 0 }) >= SPEND_LIMIT_USD) {
    throw new Error(`Predicted Jev spend exceeds $${SPEND_LIMIT_USD}`);
  }
  const usage: Usage = { inputTokens: 0, outputTokens: 0, requests: 0 };
  const byId: Record<string, CachedCase> = {}, models = new Set<string>();
  for (const [i, batch] of batches.entries()) {
    const res = await callBatch(batch); models.add(res.model);
    usage.inputTokens += res.usage.input_tokens; usage.outputTokens += res.usage.output_tokens; usage.requests += 1;
    for (const item of batch.cases) {
      const entry = byId[item.id] ?? { hashes: {}, scores: {} }, prefix = `${item.id}::`;
      entry.hashes[batch.kind] = caseHash(item, batch.kind);
      for (const [k, a] of Object.entries(res.answers)) {
        if (!k.startsWith(prefix)) continue;
        if (a.type === "choice") throw new Error(`Unexpected choice answer for ${k}`);
        entry.scores[k.slice(prefix.length)] = a.type === "noul" ? a.noul : PORTION_LEVELS.map((_, lvl) => {
          const v = a.probabilities[String(lvl)];
          if (!Number.isFinite(v)) throw new Error(`Missing score level ${lvl} for ${item.id}`);
          return v;
        });
      }
      byId[item.id] = entry;
    }
    console.log(`judged batch ${i + 1}/${batches.length}: ${batch.split} ${batch.kind}, ${batch.cases.length} cases`);
  }
  if (models.size !== 1) throw new Error(`Refresh returned multiple models: ${[...models].join(", ")}`);
  if (costUsd(usage) >= SPEND_LIMIT_USD) throw new Error(`Actual Jev spend exceeded $${SPEND_LIMIT_USD}`);
  const cache: JudgmentsCache = { version: 1, rubricVersion: RUBRIC_VERSION, model: [...models][0], cases: byId };
  validateCaseHashes(cache, cases); writeJson(CACHE_PATH, cache);
  return { cache, usage };
}
export function score(cache: JudgmentsCache, caseId: string, key: string, level?: number): number {
  const v = cache.cases[caseId]?.scores[key];
  if (level === undefined) { if (!Number.isFinite(v)) throw new Error(`Missing score ${caseId}::${key}`); return v as number; }
  if (!Array.isArray(v) || !Number.isFinite(v[level])) throw new Error(`Missing score level ${level} for ${caseId}::${key}`);
  return v[level];
}
