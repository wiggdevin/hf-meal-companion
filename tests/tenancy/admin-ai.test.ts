import "./local-only";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { generateStructured } from "@/lib/ai/adapter";
import { assertCircuitClosed } from "@/lib/ai/circuit";
import { generateGrounded } from "@/lib/ai/gemini-grounded";
import { capturePayload, lookupPayload } from "@/lib/ai/gemini-payloads";
import { generateOpenRouter } from "@/lib/ai/openrouter";
import { coachOpenRouterPayload } from "@/lib/ai/openrouter-payloads";
import { verifyPayload } from "@/lib/ai/payloads";
import { systemOne } from "@/lib/ai/typesafe";
import { HAS_BRANCH, HAS_DB, adminClient, expectAiIsolated, pair, seedAiCanary } from "./_admin-canary-helpers";
const CANARY = `canary-${crypto.randomUUID()}`, schema = z.object({ answer: z.string() });
const okJson = { text: JSON.stringify({ answer: "ok" }), inputTokens: 1, outputTokens: 1 };
describe.skipIf(!HAS_BRANCH || !HAS_DB)("the AI layer writes and counts only its caller's calls", () => {
  const c = pair({ purge: true, unstub: true, setup: async ({ b }) => { await seedAiCanary(b.id, "textToItems", CANARY); } });
  const iso = <T>(checkB: () => Promise<unknown>, runA: () => Promise<T>, checkA: (v: T) => void) =>
    expectAiIsolated(c.a.id, c.b.id, CANARY, checkB, runA, checkA);
  const blocked429 = (fn: (id: string) => Promise<unknown>, checkA: (v: unknown) => void) =>
    iso(() => expect(fn(c.b.id)).rejects.toMatchObject({ status: 429 }), () => fn(c.a.id), checkA);
  beforeEach(() => { vi.stubEnv("AI_DAILY_SPEND_CAP_USD", "5"); vi.stubEnv("AI_GLOBAL_DAILY_SPEND_CAP_USD", "1000000"); });
  it("adapter: A's call is written under A, and B's spend never blocks it", () => blocked429((userId) =>
    generateStructured({ payload: capturePayload("textToItems", { text: "tenancy", localDate: "2026-09-23" }),
      userId, admin: adminClient(), schema }, { callGemini: async () => okJson }), (v) => expect(v).toEqual({ answer: "ok" })));
  it("OpenRouter: A's call is written under A, and B's spend never blocks it", () => {
    vi.stubEnv("OPENROUTER_ATTESTED", "1"); vi.stubEnv("OPENROUTER_API_KEY", "test-openrouter-key");
    return blocked429((userId) => generateOpenRouter({ payload: coachOpenRouterPayload(["tenancy"]), userId,
      admin: adminClient(), modelId: "test/tenancy-model", schema }, { send: async () => ({ ...okJson, costUsd: 0 }) }),
    (v) => expect(v).toEqual({ answer: "ok" }));
  });
  it("grounded lookup: A's call is written under A, and B's spend never blocks it", () => blocked429((userId) =>
    generateGrounded({ payload: lookupPayload("Wheat Thins"), userId, admin: adminClient(), timeoutMs: 8_000 },
      { callGeminiGrounded: async () => ({ text: "A wheat cracker.",
        groundingMetadata: { webSearchQueries: ["wheat thins"] }, inputTokens: 1, outputTokens: 1 }) }),
  (v) => expect(v).toMatchObject({ text: "A wheat cracker." })));
  it("TypeSafe: A's call is written under A, and B's spend never blocks it", async () => {
    vi.stubEnv("TYPESAFE_API_KEY", "tenancy-key"); const real = globalThis.fetch;
    vi.stubGlobal("fetch", (async (input: string | URL | Request, init?: RequestInit) => {
      if (!String(input instanceof Request ? input.url : input).startsWith("https://api.typesafe.ai/")) return real(input, init);
      return new Response(JSON.stringify({ model: "jev", usage: { input_tokens: 1, output_tokens: 1 },
        answers: { claims_unlisted_action: { type: "noul", noul: 0.9 } } }), { status: 200 });
    }) as typeof fetch);
    const ask = (userId: string) => systemOne(
      verifyPayload({ reply: `tenancy-${crypto.randomUUID()}`, actions: [], toolNames: [] }), { userId });
    await iso(async () => expect(await ask(c.b.id)).toBeNull(),
      () => ask(c.a.id), (v) => expect(v).toMatchObject({ claims_unlisted_action: { noul: 0.9 } }));
  });
  it("circuit: B's failures may open it (provider-wide by design), but no text of B's crosses", async () => {
    const provider = `tenancy-${crypto.randomUUID()}`;
    const failures = Array.from({ length: 5 }, () => ({ user_id: c.b.id, purpose: "textToItems", provider,
      model_id: "m", sdk_version: "1", status: "provider_error", error: CANARY }));
    expect((await adminClient().from("ai_calls").insert(failures)).error).toBeNull();
    const outcome = await assertCircuitClosed(adminClient(), provider).then(() => "closed", String);
    expect(outcome).toContain("circuit open"); expect(outcome).not.toContain(CANARY);
  });
});
