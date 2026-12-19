import { afterEach, describe, expect, it, vi } from "vitest";
import { withCoachSaveTurn } from "@/tests/helpers/coach-save-turn";
import { makeFakeDb } from "@/tests/coach/_w4c1_db";
import { fallbackReq, fallbackTurnPorts, stubGeminiCoachEnv, stubOpenRouterReady } from "@/tests/coach/_w4c1_b4_helpers";

const pins = vi.hoisted(() => ({ same: false }));
vi.mock("@/lib/ai/lanes", async (orig) => {
  const actual = await orig<typeof import("@/lib/ai/lanes")>();
  return { ...actual, OPENROUTER_PINS: { ...actual.OPENROUTER_PINS, coach: "openai/gpt-5-mini",
    get coachFallback() { return pins.same ? "openai/gpt-5-mini" : "anthropic/claude-haiku"; } } };
});
vi.setConfig({ testTimeout: 20_000 });

const OR_MODEL = "openai/gpt-5-mini";
const OR_FALLBACK = "anthropic/claude-haiku";
const REQ = fallbackReq("3f1b1a2c-0000-4000-8000-000000000090");
const quota429 = () => new Error("429 RESOURCE_EXHAUSTED: You exceeded your current quota");
const overloaded503 = () => new Error("503 model overloaded");
type Errors = { ProviderHttpError: typeof import("@/lib/ai/call").ProviderHttpError;
  HttpError: typeof import("@/lib/server/auth").HttpError };

async function runOrTurn(onOr: (args: { modelId: string }, e: Errors) => Promise<unknown>,
  opts: { geminiAttested?: boolean; samePin?: boolean } = {}) {
  stubGeminiCoachEnv(); stubOpenRouterReady();
  vi.stubEnv("TYPESAFE_API_KEY", ""); vi.stubEnv("COACH_PROVIDER", "openrouter");
  if (opts.geminiAttested === false) vi.stubEnv("GEMINI_BILLING_ATTESTED", "");
  if (opts.samePin) pins.same = true;
  vi.resetModules();
  const { runTurn } = await import("@/lib/server/coach-turn");
  const { GEMINI_COACH } = await import("@/lib/ai/models");
  const errors: Errors = { ProviderHttpError: (await import("@/lib/ai/call")).ProviderHttpError,
    HttpError: (await import("@/lib/server/auth")).HttpError };
  const db = withCoachSaveTurn(makeFakeDb().client as never) as never;
  const openRouterCalls: string[] = [];
  const generateOpenRouter = vi.fn(async (a: { modelId: string }) => { openRouterCalls.push(a.modelId); return onOr(a, errors); });
  const generate = vi.fn(async () => ({ kind: "final", text: "Gemini answered." }));
  const run = runTurn(db, db, "u1", REQ, { generate: generate as never, generateOpenRouter: generateOpenRouter as never,
    ports: fallbackTurnPorts, classifyIntent: vi.fn().mockResolvedValue(null) as never,
    newId: () => "3f1b1a2c-0000-4000-8000-0000000000c1" });
  return { run, generate, openRouterCalls, GEMINI_COACH };
}
afterEach(() => { pins.same = false; vi.unstubAllEnvs(); vi.resetModules(); });

describe("OpenRouter-primary fallback direction and key/credit/route recovery", () => {
  it("flips capacity fallback with COACH_PROVIDER and skips same-model pins or unattested Gemini", async () => {
    const unatt = await runOrTurn(async () => { throw overloaded503(); }, { geminiAttested: false, samePin: true });
    await expect(unatt.run).rejects.toMatchObject({ status: 503, code: "coach_unavailable" });
    expect(unatt.openRouterCalls).toEqual([OR_MODEL]); expect(unatt.generate).not.toHaveBeenCalled();

    for (const fail of [overloaded503, () => new Error("did not answer within 5000ms")]) {
      const t = await runOrTurn(async () => { throw fail(); }, { samePin: true });
      expect((await t.run).model?.provider).toBe("gemini");
      expect(t.openRouterCalls).toEqual([OR_MODEL]); expect(t.generate).toHaveBeenCalledTimes(1);
    }
    pins.same = false;
    const q = await runOrTurn(async () => { throw quota429(); });
    expect((await q.run).model).toMatchObject({ provider: "gemini", modelId: q.GEMINI_COACH, fellBackBecause: "capacity" });
    expect(q.openRouterCalls).toEqual([OR_MODEL]); expect(q.generate).toHaveBeenCalledTimes(1);

    const same = await runOrTurn(async ({ modelId }) => {
      if (modelId === OR_MODEL) throw overloaded503();
      return { kind: "final", text: "same-key OpenRouter fallback" };
    });
    expect((await same.run).model).toMatchObject({ provider: "openrouter", modelId: OR_FALLBACK, fellBackBecause: "capacity" });
    expect(same.openRouterCalls).toEqual([OR_MODEL, OR_FALLBACK]); expect(same.generate).not.toHaveBeenCalled();

    const both = await runOrTurn(async () => { throw overloaded503(); });
    expect((await both.run).model).toMatchObject({ provider: "gemini", modelId: both.GEMINI_COACH, fellBackBecause: "capacity" });
    expect(both.openRouterCalls).toEqual([OR_MODEL, OR_FALLBACK]); expect(both.generate).toHaveBeenCalledTimes(1);
  });

  it("falls back to Gemini on 401-404, keeps 429/503 capacity paths, and blocks 400/500/spend_cap/unattested", async () => {
    for (const status of [401, 402, 403, 404]) {
      const t = await runOrTurn(async (_a, e) => { throw new e.ProviderHttpError(status, `openrouter ${status}`); });
      expect((await t.run).model).toMatchObject({ provider: "gemini", modelId: t.GEMINI_COACH, fellBackBecause: "failed" });
      expect(t.openRouterCalls).toEqual([OR_MODEL]); expect(t.generate).toHaveBeenCalledTimes(1);
    }
    const unatt = await runOrTurn(async (_a, e) => { throw new e.ProviderHttpError(401, "401"); }, { geminiAttested: false });
    await expect(unatt.run).rejects.toMatchObject({ status: 503, code: "coach_unavailable" });
    expect(unatt.generate).not.toHaveBeenCalled();
    const r429 = await runOrTurn(async (_a, e) => { throw new e.ProviderHttpError(429, "429"); });
    expect((await r429.run).model).toMatchObject({ provider: "gemini", fellBackBecause: "capacity" });
    expect(r429.openRouterCalls).toEqual([OR_MODEL]);
    const r503 = await runOrTurn(async (_a, e) => { throw new e.ProviderHttpError(503, "503"); });
    expect((await r503.run).model).toMatchObject({ provider: "gemini", fellBackBecause: "capacity" });
    expect(r503.openRouterCalls).toEqual([OR_MODEL, OR_FALLBACK]);
    for (const status of [400, 500]) {
      const t = await runOrTurn(async (_a, e) => { throw new e.ProviderHttpError(status, `${status}`); });
      await expect(t.run).rejects.toMatchObject({ status: 503, code: "coach_unavailable" });
      expect(t.generate).not.toHaveBeenCalled();
    }
    const cap = await runOrTurn(async (_a, e) => { throw new e.HttpError(429, "spend_cap", "daily AI spend cap reached"); });
    await expect(cap.run).rejects.toMatchObject({ status: 429 });
    expect(cap.generate).not.toHaveBeenCalled();
  });
});
