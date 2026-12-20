// COACH_PROVIDER & OpenRouter attestation checks (2026-10-02 DeepSeek audit & finding #4).
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { healthContextRefused } from "@/lib/ai/attestation";
import { emptyPorts, fakeDb, noClassify, OPENROUTER_ENV, stubEnv } from "./_w4c2_db";

const OPENROUTER_MODEL = "openai/gpt-5-mini";
vi.mock("@/lib/ai/lanes", async (orig) => ({
  ...(await orig<typeof import("@/lib/ai/lanes")>()),
  OPENROUTER_PINS: { ...(await orig<typeof import("@/lib/ai/lanes")>()).OPENROUTER_PINS, coach: "openai/gpt-5-mini" },
}));
vi.setConfig({ testTimeout: 20_000 });
afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); vi.restoreAllMocks(); });

describe(".env.example documents a real COACH_PROVIDER value", () => {
  it("names \"google\", not \"gemini\"", () => {
    const txt = readFileSync(new URL("../../.env.example", import.meta.url), "utf8");
    expect(txt).toMatch(/^# COACH_PROVIDER=google$/m);
    expect(txt).not.toMatch(/^# COACH_PROVIDER=gemini$/m);
  });
});

describe("COACH_PROVIDER and pinned coach model", () => {
  it.each([
    ["default", {}, "google", false, false],
    ["openrouter attested", OPENROUTER_ENV, "openrouter", true, false],
    ["openrouter missing key & attest", { COACH_PROVIDER: "openrouter", OPENROUTER_API_KEY: "", OPENROUTER_ATTESTED: "" }, "google", false, true],
    ["openrouter missing key", { COACH_PROVIDER: "openrouter", OPENROUTER_API_KEY: "", OPENROUTER_ATTESTED: "1" }, "google", false, true],
    ["openrouter missing attest", { COACH_PROVIDER: "openrouter", OPENROUTER_API_KEY: "test-openrouter-key", OPENROUTER_ATTESTED: "" }, "google", false, true],
    ["unknown provider", { COACH_PROVIDER: "anthropic" }, "google", false, false],
  ])("%s -> %s", async (_name, env, provider, isOr, warns) => {
    stubEnv(env);
    vi.resetModules();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { COACH_PROVIDER, COACH_MODEL_ID, GEMINI_COACH, isOpenRouterModelId } = await import("@/lib/ai/models");
    expect(COACH_PROVIDER).toBe(provider);
    expect(COACH_MODEL_ID).toBe(isOr ? OPENROUTER_MODEL : GEMINI_COACH);
    expect(isOpenRouterModelId(COACH_MODEL_ID)).toBe(isOr);
    if (warns) expect(warn).toHaveBeenCalled();
  });
});

describe("healthContextRefused is provider-aware", () => {
  const health = { conditions: ["ulcerative colitis"], notes: null };
  it("keeps no-modelId Gemini-only, lets attested OpenRouter pass, and still refuses Gemini", async () => {
    stubEnv({ HEALTH_CONTEXT_PROVIDER: "", GEMINI_BILLING_ATTESTED: "", OPENROUTER_ATTESTED: "1" });
    expect(healthContextRefused(health)).toBe(true);
    vi.resetModules();
    const { healthContextRefused: gRefused } = await import("@/lib/ai/attestation");
    const { GEMINI_COACH } = await import("@/lib/ai/models");
    expect(gRefused(health, GEMINI_COACH)).toBe(true);
    stubEnv(OPENROUTER_ENV);
    vi.resetModules();
    const { healthContextRefused: orRefused } = await import("@/lib/ai/attestation");
    const { COACH_MODEL_ID } = await import("@/lib/ai/models");
    expect(orRefused(health, COACH_MODEL_ID)).toBe(false);
    expect(orRefused(health)).toBe(true);
  });
});

describe("coach turn routes and attests by COACH_PROVIDER", () => {
  it.each([
    ["with Gemini pair set", { HEALTH_CONTEXT_PROVIDER: "gemini", GEMINI_BILLING_ATTESTED: "1" }, "70"],
    ["without Gemini attestation", { HEALTH_CONTEXT_PROVIDER: "", GEMINI_BILLING_ATTESTED: "" }, "80"],
  ])("COACH_PROVIDER=openrouter routes to generateOpenRouter %s", async (_name, geminiEnv, id) => {
    stubEnv({ COACH_ENABLED: "1", ...geminiEnv, ...OPENROUTER_ENV });
    vi.resetModules();
    const { runTurn } = await import("@/lib/server/coach-turn");
    const { COACH_MODEL_ID } = await import("@/lib/ai/models");
    expect(COACH_MODEL_ID).toBe(OPENROUTER_MODEL);
    const { client } = fakeDb({ saveTurn: true });
    const generate = vi.fn();
    const generateOpenRouter = vi.fn(async (args: { modelId: string }) => {
      expect(args.modelId).toBe(OPENROUTER_MODEL);
      return { kind: "final", text: "OpenRouter answered." };
    });
    const res = await runTurn(client, client, "u1",
      { threadId: null, messageId: `3f1b1a2c-0000-4000-8000-0000000000${id}`,
        text: "what should I eat", now: "2026-09-16T15:00:00.000Z", tz: "America/Denver" },
      { generate: generate as never, generateOpenRouter: generateOpenRouter as never, ports: emptyPorts(), classifyIntent: noClassify() });
    expect(generate).not.toHaveBeenCalled();
    expect(generateOpenRouter).toHaveBeenCalledTimes(1);
    expect(res.model).toMatchObject({ provider: "openrouter", modelId: OPENROUTER_MODEL });
  });

  it("history-recall synthesis records openrouter when COACH_PROVIDER=openrouter answered (2026-10-02)", async () => {
    stubEnv({ COACH_ENABLED: "1", ...OPENROUTER_ENV });
    vi.resetModules();
    const { runTurn } = await import("@/lib/server/coach-turn");
    const id = (n: number) => `3f1b1a2c-0000-4000-8000-00000000000${n}`;
    const { client } = fakeDb({ saveTurn: true, filterAll: true, tables: {
      coach_threads: [{ id: id(2), user_id: "u1", title: "Food ideas", kind: "chat", deleted_at: null }],
      coach_messages: [{ id: id(3), thread_id: id(2), user_id: "u1", role: "user",
        content: "I enjoy tofu for breakfast.", seq: 1, created_at: "2026-09-25T14:00:00Z", tool_calls: [] }],
    } });
    const generate = vi.fn();
    const generateOpenRouter = vi.fn().mockResolvedValue({ answer: "You said you enjoy tofu for breakfast. [1]" });
    const ids = [id(5), id(6)];
    const res = await runTurn(client, client, "u1",
      { threadId: null, messageId: id(4), text: "What did I say about tofu in the other chat?", historySourceThreadId: id(2) },
      { generate: generate as never, generateOpenRouter: generateOpenRouter as never, newId: () => ids.shift()!, now: () => Date.now() });
    expect(generateOpenRouter).toHaveBeenCalledTimes(1);
    expect(generate).not.toHaveBeenCalled();
    expect(res.messages[1].content).toContain("tofu for breakfast. [1]");
    expect(res.model).toMatchObject({ provider: "openrouter", modelId: OPENROUTER_MODEL });
  });
});
