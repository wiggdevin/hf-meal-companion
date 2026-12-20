/** W068: caller aborts, circuit failures, deadline origin, fallback gating, and Gemini error redaction. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { geminiHttpError } from "@/lib/ai/adapter";
import { CALLER_ABORT_ERROR, callModel, ProviderHttpError, withDeadline, type ModelCall } from "@/lib/ai/call";
import { worthGemini } from "@/lib/ai/capture";
import { assertCircuitClosed } from "@/lib/ai/circuit";
import { isCallerCancellation, isCapacityFailure, isPermissionDeniedFailure, worthAnotherModel } from "@/lib/ai/failures";
import { providerFallbackWorthTrying } from "@/lib/ai/provider-fallback";
import { worthGeminiFallback } from "@/lib/server/onboarding-extract";
import { abortErr, type Row } from "./_helpers";

type Result = { inputTokens: number; outputTokens: number };
const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));
const policy20 = { attempts: 1, budgetMs: 20, attemptMs: 20, backoffMs: [], retryable: () => false };
const hang = () => new Promise<Result>(() => undefined);
function fakeAdmin(rows: Row[]) {
  return {
    rpc: async (fn: string) => ({ error: null, data: fn.startsWith("ai_spend_reserve")
      ? [{ reservation_id: crypto.randomUUID(), allowed: true, reason: null, user_committed_usd: 0, global_committed_usd: 0 }] : true }),
    from: () => ({
      insert: async (row: Row) => { rows.push({ ...row, created_at: new Date().toISOString() }); return { error: null }; },
      select: () => {
        const where: Row = {};
        let sts: string[] = [];
        const c = { eq: (k: string, v: unknown) => { where[k] = v; return c; }, in: (_k: string, vs: string[]) => { sts = vs; return c; },
          gte: async () => ({ error: null, data: rows.filter((r) =>
            sts.includes(String(r.status)) && Object.entries(where).every(([k, v]) => r[k] === v)) }) };
        return c;
      },
    }),
  };
}
const mkCall = (rows: Row[], overrides: Partial<ModelCall<Result, string>>): ModelCall<Result, string> => ({
  payload: { purpose: "coach-verify" }, provenance: () => "coach-verify",
  target: () => ({ provider: "typesafe", model: "jev-test", sdkVersion: "test" }),
  ledger: () => ({ userId: "user-1", admin: fakeAdmin(rows) as never }), inputHash: () => "\\x00",
  maxAttemptCostUsd: () => 0.001, accept: () => "ok", price: () => 0,
  policy: { attempts: 2, budgetMs: 5_000, attemptMs: 5_000, backoffMs: [400], retryable: () => true },
  transport: { send: async () => { throw new ProviderHttpError(503, "HTTP 503"); } }, ...overrides,
});

describe("a caller abort (W068)", () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (r: unknown) => { unhandled.push(r); };
  beforeEach(() => { unhandled.length = 0; process.on("unhandledRejection", onUnhandled); });
  afterEach(() => { process.off("unhandledRejection", onUnhandled); });

  it("handles aborts during backoff, in-flight send, and open without leaking rejections", async () => {
    const [r1, r2, r3]: Row[][] = [[], [], []], [ac1, ac2, ac3] = [new AbortController(), new AbortController(), new AbortController()];
    const s1 = vi.fn(async () => { throw new ProviderHttpError(503, "HTTP 503"); });
    await expect(callModel(mkCall(r1, { signal: ac1.signal, transport: { send: s1 },
      policy: { attempts: 3, budgetMs: 5_000, attemptMs: 5_000, backoffMs: [400, 400], retryable: () => true,
        sleep: () => { ac1.abort(); return new Promise<void>(() => undefined); } } })))
      .rejects.toMatchObject({ name: "AbortError" });
    await tick();
    expect([s1.mock.calls.length, r1.length, unhandled]).toEqual([1, 1, []]);
    expect(r1[0]).toMatchObject({ status: "provider_error", error: "HTTP 503" });
    let failLater: (e: Error) => void = () => undefined;
    const s2 = vi.fn(() => new Promise<Result>((_, rej) => { failLater = rej; }));
    const done = callModel(mkCall(r2, { signal: ac2.signal, transport: { send: s2 } }));
    await tick(0);
    ac2.abort();
    await expect(done).rejects.toMatchObject({ name: "AbortError" });
    failLater(new ProviderHttpError(503, "HTTP 503"));
    await tick();
    const s3 = vi.fn(async () => ({ inputTokens: 1, outputTokens: 1 }));
    await expect(callModel(mkCall(r3, { signal: ac3.signal, transport: { open: async () => { ac3.abort(); }, send: s3 } })))
      .rejects.toMatchObject({ name: "AbortError" });
    expect([s2.mock.calls.length, r2[0].error, s3.mock.calls.length, r3[0].error, unhandled])
      .toEqual([1, CALLER_ABORT_ERROR, 0, CALLER_ABORT_ERROR, []]);
  });
  it("leaves circuit closed after 5 caller aborts, opens after 5 provider failures", async () => {
    const rows: Row[] = [];
    for (let i = 0; i < 5; i++) {
      const ac = new AbortController();
      await callModel(mkCall(rows, { signal: ac.signal, transport: { send: () => { setTimeout(() => ac.abort(), 0); return hang(); } } }))
        .catch(() => undefined);
    }
    expect([rows.length, rows.every((r) => r.error === CALLER_ABORT_ERROR)]).toEqual([5, true]);
    const admin = fakeAdmin(rows) as never;
    await expect(assertCircuitClosed(admin, "typesafe", "jev-test")).resolves.toBeUndefined();
    for (let i = 0; i < 5; i++) {
      await callModel(mkCall(rows, { policy: { ...policy20, budgetMs: 5_000, attemptMs: 5_000 } })).catch(() => undefined);
    }
    await expect(assertCircuitClosed(admin, "typesafe", "jev-test")).rejects.toThrow(/circuit open/);
  });
  it("distinguishes caller-deadline budgets, prior provider failures, and ordinary timeouts", async () => {
    const [r1, r2, r3]: Row[][] = [[], [], []], hangFn = vi.fn(hang);
    await expect(callModel(mkCall(r1, { callerDeadline: true, transport: { send: hangFn }, policy: policy20 })))
      .rejects.toMatchObject({ name: "AbortError" });
    let n = 0;
    const send = vi.fn(() => (n++ === 0 ? Promise.reject(new ProviderHttpError(529, "HTTP 529")) : hang()));
    await callModel(mkCall(r2, { callerDeadline: true, transport: { send },
      policy: { attempts: 2, budgetMs: 200, attemptMs: 50, backoffMs: [0], retryable: () => true } })).catch(() => undefined);
    await callModel(mkCall(r3, { transport: { send: hangFn }, policy: policy20 })).catch(() => undefined);
    expect([r1[0], send.mock.calls.length, r2[0], r3[0].status, r3[0].error !== CALLER_ABORT_ERROR]).toEqual([
      expect.objectContaining({ status: "timeout", error: CALLER_ABORT_ERROR }), 2,
      expect.objectContaining({ status: "provider_error", error: "HTTP 529" }), "timeout", true]);
  });
});
describe("provider deadline origin & fallback cancellation", () => {
  afterEach(() => vi.useRealTimers());
  it("reports known provider timeout when SDK rejects on abort", async () => {
    vi.useFakeTimers();
    const aborted = vi.fn();
    const pending = withDeadline(10, (sig) => new Promise<never>((_r, rej) => {
      sig.addEventListener("abort", () => { aborted(); rej(abortErr("aborted")); });
    })).then(() => null, (e: unknown) => e);
    await vi.advanceTimersByTimeAsync(10);
    const err = await pending;
    expect(aborted).toHaveBeenCalledTimes(1);
    expect(err).toMatchObject({ name: "AbortError", message: "the provider did not answer within 10ms" });
    expect([isCallerCancellation(err), providerFallbackWorthTrying(err)]).toEqual([false, true]);
  });
  it.each([providerFallbackWorthTrying, worthGemini, worthGeminiFallback])("keeps caller cancellation final", (pred) => {
    expect(["the caller stopped waiting for the model", "This operation was aborted"].map((m) => pred(abortErr(m))))
      .toEqual([false, false]);
    expect(["the provider did not answer within 5000ms", "timed out"].map((m) => pred(abortErr(m)))).toEqual([true, true]);
  });
});
describe("failure classification & geminiHttpError redaction", () => {
  const SECRET = "I had salmon at Mom's";
  const open = new Error("circuit open for google gemini-3.6-flash: 5 failures in the last 10 minutes");
  const denied = new ProviderHttpError(403, "gemini 403: PERMISSION_DENIED: Your project has been denied access. Please contact support.");
  it("classifies open circuits and 403 PERMISSION_DENIED", () => {
    expect([isCapacityFailure(open), worthAnotherModel(open)]).toEqual([true, true]);
    expect([worthAnotherModel(new Error("schema_invalid: reply did not match")),
      worthAnotherModel(Object.assign(new Error("quota"), { status: 429 }))]).toEqual([false, false]);
    expect([isPermissionDeniedFailure(denied), isPermissionDeniedFailure(new ProviderHttpError(403, "openrouter 403: denied access")),
      worthAnotherModel(denied), isCapacityFailure(denied),
      isPermissionDeniedFailure(new ProviderHttpError(403, "media_not_owned: that file is not yours")),
      isPermissionDeniedFailure(Object.assign(new Error("denied access"), { status: 404 })),
      isPermissionDeniedFailure("not an error at all")]).toEqual([true, true, false, false, false, false, false]);
  });
  it.each([
    [400, `bad request near "${SECRET}"`, "gemini 400", null, null, null],
    [403, `PERMISSION_DENIED: Your project has been denied access. ${SECRET}`, "gemini 403: PERMISSION_DENIED", true, null, false],
    [503, `The model is overloaded. ${SECRET}`, "gemini 503: UNAVAILABLE", null, true, true],
    [503, `response_schema is invalid: ${SECRET}`, "gemini 503: schema", null, null, false],
    [400, "RESOURCE_EXHAUSTED: quota exceeded", "gemini 400: RESOURCE_EXHAUSTED", null, null, false],
  ] as const)("redacts gemini %d keeping only status/code", (status, message, expected, isDenied, isCap, worthRetry) => {
    const e = geminiHttpError({ status, message });
    expect([e?.message, e?.status]).toEqual([expected, status]);
    if (isDenied !== null) expect(isPermissionDeniedFailure(e)).toBe(isDenied);
    if (isCap !== null) expect(isCapacityFailure(e)).toBe(isCap);
    if (worthRetry !== null) expect(worthAnotherModel(e)).toBe(worthRetry);
  });
  it("returns null for an error with no status", () => { expect(geminiHttpError(new Error(SECRET))).toBeNull(); });
});
