/** TypeSafe System One (Jev) accelerator transport; every failure degrades to null. */
import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";
import { callModel, CallRefused, ProviderHttpError, SchemaRejection, type Ledger } from "@/lib/ai/call";
import { CALL_REGISTRY, type CallSite } from "@/lib/ai/call-registry";
import { JEV_MODEL } from "@/lib/ai/models";
import { JEV_HEALTH_REFUSAL, jevHealthGateOn } from "@/lib/ai/jev-health";
import { jevCarriesHealth, jevProvenance, type JevPayload, type JevPurpose } from "@/lib/ai/payloads";
import { claimJevCall } from "@/lib/ai/request-budget";
import { adminClient } from "@/lib/server/admin";
import type { Answers, Question, Questions } from "@/lib/ai/jev-types";

export type {
  Answers, ChoiceAnswer, ChoiceQuestion, NoulAnswer, NoulQuestion, Question, Questions, ScoreAnswer, ScoreQuestion,
} from "@/lib/ai/jev-types";
export { choice, noul, score } from "@/lib/ai/jev-types";
const ENDPOINT = "https://api.typesafe.ai/v1/systemone";
const [DEFAULT_DEADLINE_MS, RETRY_BACKOFF_MS, INPUT_USD_PER_MILLION, CAP_WARNING_INTERVAL_MS] = [3_000, 400, 0.042, 60_000];
const SDK_VERSION = "http-v1";
const RETRYABLE_STATUSES = new Set([429, 529]);
let lastCapWarningAt = Number.NEGATIVE_INFINITY;
let lastMissingUserWarningAt = Number.NEGATIVE_INFINITY;
const warn = (reason: string, key?: string) => console.warn("[typesafe] " + (key ? reason.replaceAll(key, "[redacted]") : reason));
function warnThrottled(kind: "cap" | "user"): void {
  const now = Date.now();
  if (now - (kind === "cap" ? lastCapWarningAt : lastMissingUserWarningAt) < CAP_WARNING_INTERVAL_MS) return;
  if (kind === "cap") { lastCapWarningAt = now; warn("skipped: daily cap"); }
  else { lastMissingUserWarningAt = now; warn("systemOne without userId: daily cap not enforced"); }
}
export type SystemOneOptions = { deadlineMs?: number; userId?: string; signal?: AbortSignal; noRetry?: boolean };
const probability = z.number().min(0).max(1);
const keyedProbabilities = (keys: string[]) => z.object(Object.fromEntries(keys.map((k) => [k, probability]))).strict();
function answerSchema(question: Question): z.ZodType {
  if (question.type === "noul") return z.object({ type: z.literal("noul"), noul: probability }).strict();
  if (question.type === "choice") {
    const keys = Object.keys(question.criteria);
    if (keys.length === 0) return z.never();
    return z.object({
      type: z.literal("choice"), choice: z.enum(keys as [string, ...string[]]),
      probabilities: keyedProbabilities(keys), confidence: probability,
    }).strict();
  }
  const keys = question.criteria.map((_, i) => String(i));
  const legend = z.object(Object.fromEntries(question.criteria.map((level, i) => [String(i), z.literal(level)]))).strict();
  return z.object({
    type: z.literal("score"), score: z.number().min(0).max(keys.length - 1),
    legend, probabilities: keyedProbabilities(keys), confidence: probability,
  }).strict();
}
const ENVELOPE = z.object({
  model: z.string().min(1), answers: z.unknown(),
  usage: z.object({ input_tokens: z.number().int().nonnegative(), output_tokens: z.number().int().nonnegative() }).strict(),
}).strict();
type JevResult = { model: string; answers: unknown; inputTokens: number; outputTokens: number };

function parseAnswers<Q extends Questions>(questions: Q, answers: unknown): Answers<Q> {
  const shape = Object.fromEntries(Object.entries(questions).map(([name, q]) => [name, answerSchema(q)]));
  const parsed = z.object(shape).strict().safeParse(answers);
  if (!parsed.success) throw new SchemaRejection("malformed answer");
  return parsed.data as Answers<Q>;
}
/** Redact error bodies for non-D0 purposes because provider errors may echo user content. */
const redactsErrors = (purpose: string) => (CALL_REGISTRY as Record<string, CallSite>)[purpose]?.dataClass !== "D0";
async function postSystemOne(body: string, key: string, signal: AbortSignal, redact: boolean): Promise<JevResult> {
  const response = await fetch(ENDPOINT, {
    method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body, signal,
  });
  if (!response.ok) {
    if (redact) {
      await response.body?.cancel().catch(() => undefined);
      throw new ProviderHttpError(response.status, `HTTP ${response.status}`);
    }
    throw new ProviderHttpError(response.status, `HTTP ${response.status}: ${(await response.text()).slice(0, 200)}`);
  }
  let json: unknown;
  try { json = await response.json(); } catch { throw new SchemaRejection("malformed answer"); }
  const env = ENVELOPE.safeParse(json);
  if (!env.success) throw new SchemaRejection("malformed answer");
  return { model: env.data.model, answers: env.data.answers, inputTokens: env.data.usage.input_tokens, outputTokens: env.data.usage.output_tokens };
}

class JevSkip extends Error {}
function degradeReason(error: unknown): string | null {
  if (error instanceof JevSkip || error instanceof CallRefused) return error.message;
  if ((error as { code?: unknown } | null)?.code === "spend_cap") { warnThrottled("cap"); return null; }
  if (error instanceof SchemaRejection) return "malformed answer";
  if (error instanceof ProviderHttpError) return error.message;
  if (error instanceof Error && error.name === "AbortError") return "request timed out";
  return `request failed: ${error instanceof Error ? error.message : String(error)}`;
}

function jevLedger(userId: string | undefined): Ledger | null {
  if (!userId) { warnThrottled("user"); return null; }
  try { return { userId, admin: adminClient() }; }
  catch (error) {
    console.error("ai spend ledger unavailable; skipping the Jev call (fail closed)", { error });
    throw new JevSkip("spend ledger unavailable");
  }
}

export async function systemOne<P extends JevPurpose, Q extends Questions>(
  payload: JevPayload<P, Q>, options: SystemOneOptions = {},
): Promise<Answers<Q> | null> {
  const key = process.env.TYPESAFE_API_KEY;
  const deadlineMs = options.deadlineMs ?? DEFAULT_DEADLINE_MS;
  let body = "";
  try {
    return await callModel({
      payload, provenance: jevProvenance,
      target: () => ({ provider: "typesafe", model: JEV_MODEL, sdkVersion: SDK_VERSION }),
      admit: () => {
        if (!key) throw new JevSkip("TYPESAFE_API_KEY is not configured");
        if (jevCarriesHealth(payload) && jevHealthGateOn()) throw new JevSkip(JEV_HEALTH_REFUSAL);
        body = JSON.stringify({ state: payload.state, model: JEV_MODEL, questions: payload.questions });
        const logicalCallKey = createHash("sha256").update(payload.purpose).update("\0").update(body).digest("hex");
        if (!claimJevCall(payload.purpose, logicalCallKey)) throw new JevSkip("skipped: request budget");
      },
      ledger: () => jevLedger(options.userId),
      inputHash: () => `\\x${createHash("sha256").update(body).digest("hex")}`,
      signal: options.signal,
      callerDeadline: options.noRetry === true,
      policy: {
        attempts: options.noRetry ? 1 : 2, budgetMs: deadlineMs, attemptMs: deadlineMs, backoffMs: [RETRY_BACKOFF_MS],
        retryable: (e) => !options.noRetry && e instanceof ProviderHttpError && RETRYABLE_STATUSES.has(e.status),
      },
      transport: { send: (signal) => postSystemOne(body, key ?? "", signal, redactsErrors(payload.purpose)) },
      accept: (result) => parseAnswers(payload.questions, result.answers),
      price: (_model, billed) => billed.inputTokens * INPUT_USD_PER_MILLION / 1_000_000,
      ledgerModel: (result) => result.model,
      maxAttemptCostUsd: () => (Buffer.byteLength(body, "utf8") + 1024) * INPUT_USD_PER_MILLION / 1_000_000,
    });
  } catch (error) {
    const reason = degradeReason(error);
    if (reason) warn(reason, key);
    return null;
  }
}
