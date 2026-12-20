import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/ai/lanes", async (orig) => {
  const actual = await orig<typeof import("@/lib/ai/lanes")>();
  return { ...actual, OPENROUTER_PINS: { ...actual.OPENROUTER_PINS, coachFallback: "openai/gpt-5-mini" } };
});
import { SchemaRejection } from "@/lib/ai/call";
import { COACH_FALLBACK_MODEL_ID, COACH_MODEL_ID, GEMINI_FLASH } from "@/lib/ai/models";
import { makeFakeDb, runFakeTurn, savedAssistant } from "@/tests/coach/_w4c1_db";
import { fallbackReq, fallbackTurnPorts, stubGeminiCoachEnv, stubOpenRouterReady } from "@/tests/coach/_w4c1_b4_helpers";

const OR_MODEL = "openai/gpt-5-mini";
const REQ = fallbackReq("3f1b1a2c-0000-4000-8000-000000000060");
const quota429 = () => new Error("429 RESOURCE_EXHAUSTED: You exceeded your current quota");
const overloaded503 = () => new Error("503 model overloaded");
const timeoutErr = () => Object.assign(new Error("the provider did not answer within 4972ms"), { name: "AbortError" });

async function runGeminiTurn(onGemini: (id: string) => Promise<unknown>, onOr?: () => Promise<unknown>) {
  const { client, writes } = makeFakeDb();
  const geminiCalls: string[] = [];
  const generate = vi.fn(async (a: { route?: { modelId: string } }) => {
    const id = a.route?.modelId ?? ""; geminiCalls.push(id); return onGemini(id);
  }) as never;
  const generateOpenRouter = vi.fn(async () => (onOr ? onOr() : { kind: "final", text: "OpenRouter answered." })) as never;
  return { promise: runFakeTurn(client, "u1", REQ, { generate, generateOpenRouter, ports: fallbackTurnPorts }),
    geminiCalls, generateOpenRouter, writes };
}
beforeEach(() => stubGeminiCoachEnv());
afterEach(() => vi.unstubAllEnvs());

describe("Gemini-primary fallback model and OpenRouter capacity fallback", () => {
  it("retries once on GEMINI_FLASH when OpenRouter is unconfigured and persists model_id", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", ""); vi.stubEnv("OPENROUTER_ATTESTED", "");
    expect(COACH_FALLBACK_MODEL_ID).toBe(GEMINI_FLASH);
    expect(COACH_FALLBACK_MODEL_ID).not.toBe(COACH_MODEL_ID);
    const ok = await runGeminiTurn(async () => ({ kind: "final", text: "Have the chicken." }));
    expect((await ok.promise).model.modelId).toBe(COACH_MODEL_ID); expect(ok.geminiCalls).toEqual([COACH_MODEL_ID]);
    const retried = await runGeminiTurn(async (id) => {
      if (id === COACH_MODEL_ID) throw overloaded503();
      return { kind: "final", text: "Have the chicken." };
    });
    expect((await retried.promise).model.modelId).toBe(COACH_FALLBACK_MODEL_ID);
    expect(retried.geminiCalls).toEqual([COACH_MODEL_ID, COACH_FALLBACK_MODEL_ID]);
    expect(savedAssistant(retried.writes)?.model_id).toBe(COACH_FALLBACK_MODEL_ID);
    const both = await runGeminiTurn(async () => { throw overloaded503(); });
    await expect(both.promise).rejects.toMatchObject({ status: 503, code: "coach_unavailable" });
    expect(both.geminiCalls).toEqual([COACH_MODEL_ID, COACH_FALLBACK_MODEL_ID]);
  });

  it("goes straight to OpenRouter on 429/503/timeout, recovers on 400, and gates on readiness/schema/abort", async () => {
    stubOpenRouterReady();
    for (const [fail, checkSaved] of [[quota429, true], [overloaded503, false], [timeoutErr, false]] as const) {
      const t = await runGeminiTurn(async () => { throw fail(); });
      const res = await t.promise;
      expect(t.geminiCalls).toEqual([COACH_MODEL_ID]); expect(t.generateOpenRouter).toHaveBeenCalledTimes(1);
      expect(res.model).toMatchObject({
        modelId: OR_MODEL, ...(checkSaved ? { provider: "openrouter", fellBackBecause: "capacity" } : {}),
      });
      if (checkSaved) expect(savedAssistant(t.writes)?.model_id).toBe(OR_MODEL);
    }
    const rec = await runGeminiTurn(
      async (id) => { if (id === COACH_MODEL_ID) throw overloaded503(); return { kind: "final", text: "Gemini 2" }; },
      async () => { throw new Error("openrouter 400 bad request"); });
    expect((await rec.promise).model.modelId).toBe(COACH_FALLBACK_MODEL_ID);
    expect(rec.generateOpenRouter).toHaveBeenCalledTimes(1);
    expect(rec.geminiCalls).toEqual([COACH_MODEL_ID, COACH_FALLBACK_MODEL_ID]);

    for (const fail of [new SchemaRejection("bad structured reply"),
      Object.assign(new Error("the caller stopped waiting for the model"), { name: "AbortError" })]) {
      const stop = await runGeminiTurn(async () => { throw overloaded503(); }, async () => { throw fail; });
      await expect(stop.promise).rejects.toMatchObject({ status: 503, code: "coach_unavailable" });
      expect(stop.geminiCalls).toEqual([COACH_MODEL_ID]); expect(stop.generateOpenRouter).toHaveBeenCalledTimes(1);
    }
    for (const [key, attested] of [["", ""], ["test-openrouter-key", ""], ["", "1"]]) {
      vi.stubEnv("OPENROUTER_API_KEY", key); vi.stubEnv("OPENROUTER_ATTESTED", attested);
      const t = await runGeminiTurn(async () => { throw overloaded503(); });
      await expect(t.promise).rejects.toMatchObject({ status: 503, code: "coach_unavailable" });
      expect(t.generateOpenRouter).not.toHaveBeenCalled();
    }
  });
});
