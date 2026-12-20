import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { callModel, SchemaRejection, type ModelCall } from "@/lib/ai/call";
import { coachOpenRouterPayload, openRouterProvenance } from "@/lib/ai/openrouter-payloads";
import { spendAdmin } from "@/tests/ai/spend-admin";

type FakeResult = { inputTokens: number; outputTokens: number; costUsd: number };

function runCall(
  over: Partial<Pick<ModelCall<FakeResult, never>, "policy" | "transport" | "accept" | "surchargeUsd">>,
) {
  vi.stubEnv("OPENROUTER_ATTESTED", "1");
  const inserted: Record<string, unknown>[] = [];
  const admin = spendAdmin([], inserted);
  const payload = coachOpenRouterPayload(["USER: hi"]);
  const done = callModel<FakeResult, never>({
    payload,
    provenance: openRouterProvenance,
    target: () => ({ provider: "openrouter", model: "openai/gpt-5-mini", sdkVersion: "test" }),
    ledger: () => ({ userId: "u1", admin: admin as never }),
    inputHash: () => `\\x${createHash("sha256").update(payload.text).digest("hex")}`,
    policy: { attempts: 3, budgetMs: 5_000, attemptMs: 2_000, backoffMs: [0, 0], retryable: () => true },
    transport: { send: async () => { throw new Error("unreachable"); } },
    accept: () => { throw new Error("never reached"); },
    price: () => 0,
    maxAttemptCostUsd: () => 0.05,
    ...over,
  }).catch((e: unknown) => e);
  return { done, inserted };
}

describe("callModel", () => {
  afterEach(() => { vi.unstubAllEnvs(); });

  it("accumulates surcharge cost across schema-invalid answers into one failure row", async () => {
    let sent = 0;
    const { done, inserted } = runCall({
      policy: {
        attempts: 2, budgetMs: 5_000, attemptMs: 2_000, backoffMs: [0],
        retryable: (e) => e instanceof SchemaRejection,
      },
      transport: { send: async () => { sent += 1; return { inputTokens: 10, outputTokens: 5, costUsd: 0.01 }; } },
      accept: () => { throw new SchemaRejection("model output failed the schema"); },
      surchargeUsd: (r) => r.costUsd,
    });
    expect(await done).toBeInstanceOf(SchemaRejection);
    expect(sent).toBe(2);
    expect(inserted).toHaveLength(1);
    expect(inserted[0]).toMatchObject({ status: "schema_invalid", input_tokens: 20, output_tokens: 10 });
    expect(inserted[0].cost_estimate).toBeCloseTo(0.02, 6);
  });

  it.each([
    [true, 3, 2],
    [false, 1, 1],
  ])("asks beforeRetry before each retry (allow=%s)", async (allow, expectedSent, expectedCalls) => {
    let sent = 0;
    const beforeRetry = vi.fn(async () => allow);
    const { done, inserted } = runCall({
      policy: { attempts: 3, budgetMs: 5_000, attemptMs: 2_000, backoffMs: [0, 0], retryable: () => true, beforeRetry },
      transport: { send: async () => { sent += 1; throw new Error("boom"); } },
    });
    const error = await done;
    expect(error).toBeInstanceOf(Error);
    if (!allow) expect((error as Error).message).toBe("boom");
    expect(sent).toBe(expectedSent);
    expect(beforeRetry).toHaveBeenCalledTimes(expectedCalls);
    expect(inserted).toHaveLength(1);
  });

  it.each([
    ["403 denial", Object.assign(new Error("PERMISSION_DENIED: Your project has been denied access."), { status: 403 }),
      { status: "permission_denied", input_tokens: 0, output_tokens: 0,
        error: "PERMISSION_DENIED: Your project has been denied access." }, 3],
    ["generic network error", new Error("getaddrinfo ENOTFOUND"), { status: "error" }, 1],
  ])("classifies and records transport.open() %s", async (_label, err, expected, attempts) => {
    let sent = 0;
    const { done, inserted } = runCall({
      policy: { attempts, budgetMs: 5_000, attemptMs: 2_000, backoffMs: [0, 0], retryable: () => true },
      transport: {
        open: async () => { throw err; },
        send: async () => { sent += 1; return { inputTokens: 0, outputTokens: 0, costUsd: 0 }; },
      },
    });
    expect(await done).toBe(err);
    expect(sent).toBe(0);
    expect(inserted).toHaveLength(1);
    expect(inserted[0]).toMatchObject(expected);
  });
});
