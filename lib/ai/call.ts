/** Governed model-call pipeline: provenance -> registry -> attestation -> admit -> circuit -> spend -> transport -> ledger. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { assertGeminiAttested, assertOpenRouterAttested } from "@/lib/ai/attestation";
import {
  BACKGROUND_PURPOSES, CALL_REGISTRY, callRefusal, type CallProvider, type CallSite, type DataClass,
} from "@/lib/ai/call-registry";
import { aiCallRow, CALLER_ABORT_ERROR, type AiStatus, type Billed, writeAiCall } from "@/lib/ai/call-ledger";
import { assertCircuitClosed } from "@/lib/ai/circuit";
import { isCapacityFailure, isPermissionDeniedFailure } from "@/lib/ai/failures";
import { reserveSpend, settleSpend } from "@/lib/ai/spend";

export { CALLER_ABORT_ERROR, type Billed } from "@/lib/ai/call-ledger";
export class SchemaRejection extends Error {}
/** Well-formed reply rejected as unusable (e.g. unreadable label); billed once, never retried. */
export class UnusableReply extends SchemaRejection {
  constructor(reason: string) { super(`reply refused: ${reason}`); this.name = "UnusableReply"; }
}
export type Refuse<T> = (value: T) => string | null;
export type RefuseArg<T> = { refuse?: Refuse<T> };

export function acceptRefused<T>(value: T, refuse?: Refuse<T>): T {
  const reason = refuse?.(value);
  if (reason) throw new UnusableReply(reason);
  return value;
}
export const isFinalReply = (e: unknown): boolean => e instanceof UnusableReply;
export const geminiRetryable = (abandonOnCapacity?: boolean) => (e: unknown): boolean =>
  !isFinalReply(e) && !isPermissionDeniedFailure(e) && !(abandonOnCapacity && isCapacityFailure(e));
/** Parse JSON without quoting model content in error messages. */
export function parseModelJson(text: string): unknown {
  try { return JSON.parse(text); }
  catch (e) {
    const at = e instanceof Error ? /position (\d+)/.exec(e.message)?.[1] : undefined;
    throw new SchemaRejection(`model output is not valid JSON: ${text.length} chars${at === undefined ? "" : `, failed at position ${at}`}`);
  }
}
type SummarisedIssue = { path: readonly PropertyKey[]; code: string; params?: Record<string, unknown> };

export function schemaIssueSummary(error: { issues: readonly SummarisedIssue[] }): string {
  const issues = error.issues.slice(0, 8).map((i) => {
    const reason = typeof i.params?.reason === "string" ? `(${i.params.reason})` : "";
    return `${i.path.map(String).join(".") || "(root)"}:${i.code}${reason}`;
  });
  return `${issues.join("; ")}${error.issues.length > 8 ? ` (+${error.issues.length - 8} more)` : ""}`;
}

export class ProviderHttpError extends Error {
  constructor(public status: number, message: string) { super(message); this.name = "ProviderHttpError"; }
}

export class CallRefused extends Error {
  constructor(reason: string) { super(`refused: ${reason}`); this.name = "CallRefused"; }
}

export function classifyFailure(e: unknown): AiStatus {
  if (e instanceof SchemaRejection) return "schema_invalid";
  if (isPermissionDeniedFailure(e)) return "permission_denied";
  if (e instanceof ProviderHttpError) return "provider_error";
  if (e instanceof Error && (e.name === "AbortError" || /timed? ?out/i.test(e.message))) return "timeout";
  return "error";
}
export const attestationRequired = (provider: CallProvider, dataClass: DataClass): boolean =>
  (provider === "google" || provider === "openrouter") && dataClass !== "D0";
export async function withDeadline<T>(ms: number, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expiry = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error(`the provider did not answer within ${ms}ms`);
      err.name = "AbortError";
      reject(err);
      controller.abort();
    }, ms);
  });
  try {
    return await Promise.race([run(controller.signal), expiry]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
const callerAborted = (): Error => Object.assign(new Error("the caller stopped waiting for the model"), { name: "AbortError" });
function untilAborted<T>(run: Promise<T>, signal: AbortSignal | undefined, abortError: () => Error): Promise<T> {
  if (!signal) return run;
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError());
    if (signal.aborted) { run.catch(() => undefined); return onAbort(); }
    signal.addEventListener("abort", onAbort, { once: true });
    run.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}
const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
function sleepUnlessAborted(sleep: (ms: number) => Promise<void>, ms: number, signal?: AbortSignal): Promise<void> {
  if (!signal) return sleep(ms);
  if (signal.aborted) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const done = () => { signal.removeEventListener("abort", done); resolve(); };
    signal.addEventListener("abort", done, { once: true });
    sleep(ms).then(done, done);
  });
}
type RetryPolicy = {
  attempts: number; budgetMs: number; attemptMs: number; backoffMs: readonly number[];
  retryable: (e: unknown) => boolean; beforeRetry?: () => Promise<boolean>; sleep?: (ms: number) => Promise<void>;
};
export type Transport<R extends Billed> = {
  open?: () => Promise<void>; send: (signal: AbortSignal, model: string) => Promise<R>; close?: () => Promise<void>;
};
export type Ledger = { userId: string; admin: SupabaseClient };
export type ModelCall<R extends Billed, T> = {
  payload: { readonly purpose: string }; provenance: (payload: unknown) => string | null;
  target: () => { provider: CallProvider; model: string; sdkVersion: string };
  admit?: () => void; ledger: () => Ledger | null; inputHash: () => string;
  maxAttemptCostUsd: (model: string) => number; signal?: AbortSignal; callerDeadline?: boolean;
  abortError?: () => Error; policy: RetryPolicy; transport: Transport<R>; accept: (result: R) => T;
  price: (model: string, billed: Billed) => number; surchargeUsd?: (result: R) => number;
  ledgerModel?: (result: R) => string; observe?: (model: string, result: R) => void;
};
type RecordFn = (status: AiStatus, billed: Billed | null, error: string | null, costUsd: number, model?: string) => Promise<void>;
export async function callModel<R extends Billed, T>(call: ModelCall<R, T>): Promise<T> {
  const abortError = call.abortError ?? callerAborted;
  if (call.signal?.aborted) throw abortError();
  const { purpose } = call.payload;
  if (call.provenance(call.payload) !== purpose) {
    throw new CallRefused("the payload was not made by this purpose's payload builder");
  }
  const { provider, model, sdkVersion } = call.target();
  const refusal = callRefusal(purpose, provider);
  if (refusal) throw new CallRefused(refusal);
  const site: CallSite = (CALL_REGISTRY as Record<string, CallSite>)[purpose];
  if (attestationRequired(provider, site.dataClass)) {
    if (provider === "openrouter") assertOpenRouterAttested(); else assertGeminiAttested();
  }
  call.admit?.();
  const ledger = call.ledger();
  const inputHash = call.inputHash();
  const started = Date.now();
  if (ledger) await assertCircuitClosed(ledger.admin, provider, model);
  const reserveUsd = call.maxAttemptCostUsd(model) * Math.max(1, call.policy.attempts);
  const reservation = ledger
    ? await reserveSpend(ledger.admin, ledger.userId, reserveUsd, { background: BACKGROUND_PURPOSES.has(purpose) })
    : null;
  let actualUsd = 0;
  const settled: RecordFn = (status, billed, error, costUsd, recordedModel = model) => {
    actualUsd = costUsd;
    return ledger
      ? writeAiCall(ledger.admin, aiCallRow({
        userId: ledger.userId, purpose, provider, model: recordedModel, sdkVersion, inputHash,
        started, status, billed, costUsd, error, spendReservationId: reservation?.id ?? null,
      }))
      : Promise.resolve();
  };
  try {
    if (call.signal?.aborted) throw abortError();
    try {
      await call.transport.open?.();
    } catch (e) {
      if (call.signal?.aborted) {
        await settled("timeout", null, CALLER_ABORT_ERROR, 0);
        throw abortError();
      }
      await settled(classifyFailure(e), null, e instanceof Error ? e.message : "unknown", 0);
      throw e;
    }
    try {
      return await attempt(call, model, abortError, settled);
    } finally {
      await call.transport.close?.();
    }
  } finally {
    if (ledger && reservation) await settleSpend(ledger.admin, reservation, actualUsd);
  }
}

async function attempt<R extends Billed, T>(
  call: ModelCall<R, T>, model: string, abortError: () => Error, record: RecordFn,
): Promise<T> {
  const { policy, signal } = call;
  const sleep = policy.sleep ?? defaultSleep;
  const deadlineAt = Date.now() + policy.budgetMs;
  let billed: Billed | null = null;
  let surchargeUsd = 0;
  let lastError: unknown = null;
  let providerError: unknown = null;
  const callersStop = (e: unknown) => signal?.aborted === true
    || (call.callerDeadline === true && classifyFailure(e) === "timeout");
  const addBilled = (a: Billed | null, b: Billed): Billed => ({
    inputTokens: (a?.inputTokens ?? 0) + b.inputTokens,
    outputTokens: (a?.outputTokens ?? 0) + b.outputTokens,
  });
  for (let n = 0; n < policy.attempts; n++) {
    if (signal?.aborted || deadlineAt - Date.now() <= 0) break;
    if (n > 0 && policy.beforeRetry && !(await policy.beforeRetry())) break;
    const remainingMs = deadlineAt - Date.now();
    if (signal?.aborted || remainingMs <= 0) break;
    try {
      const result = await withDeadline(Math.min(policy.attemptMs, remainingMs), (deadline) =>
        untilAborted(call.transport.send(signal ? AbortSignal.any([deadline, signal]) : deadline, model), signal, abortError));
      call.observe?.(model, result);
      billed = addBilled(billed, result);
      surchargeUsd += call.surchargeUsd?.(result) ?? 0;
      const value = call.accept(result);
      const recordedModel = call.ledgerModel?.(result) ?? model;
      await record("ok", billed, null, call.price(recordedModel, billed) + surchargeUsd, recordedModel);
      return value;
    } catch (e) {
      lastError = e;
      if (!callersStop(e)) providerError = e;
      if (signal?.aborted || !policy.retryable(e)) break;
      const backoff = policy.backoffMs[n] ?? 0;
      if (n < policy.attempts - 1 && deadlineAt - Date.now() > backoff) await sleepUnlessAborted(sleep, backoff, signal);
      if (signal?.aborted) break;
    }
  }
  const failure = providerError ?? lastError;
  const stoppedByCaller = providerError === null && callersStop(lastError);
  const message = stoppedByCaller ? CALLER_ABORT_ERROR : failure instanceof Error ? failure.message : "unknown";
  await record(stoppedByCaller ? "timeout" : classifyFailure(failure), billed, message,
    billed ? call.price(model, billed) + surchargeUsd : 0);
  if (signal?.aborted) throw abortError();
  throw lastError instanceof Error ? lastError : new Error(message);
}
