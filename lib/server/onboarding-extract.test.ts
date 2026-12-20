// BRIEF.md §6 Lane 1: local safety guard, no demographics in payloads, ≤5 calls, fallback rules.
import { afterEach, describe, expect, it, vi } from "vitest";
import { runOnboardingExtraction, worthGeminiFallback } from "@/lib/server/onboarding-extract";
import { ProviderHttpError, SchemaRejection } from "@/lib/ai/adapter";
import { extractFastPath, redactAgeAndSex } from "@/lib/coach/onboarding-fast-path";
import { onboardingFactsSchema, onboardingModelFactsSchema } from "@/lib/coach/ui-blocks";
import { ONBOARDING_MAX_MODEL_CALLS } from "@/lib/coach/onboarding-call-budget";

const NOW = new Date("2026-10-06T12:00:00Z");
const GOAL = "I want to lose fat";
const OK = onboardingFactsSchema.parse({ goal: "lose_fat", confidence: { goal: 0.9 } });
let seq = 0;
const ctx = (): { userId: string; admin: never } => ({ userId: `onboarding-extract-test-u${(seq += 1)}`, admin: {} as never });
const readyOR = () => { vi.stubEnv("OPENROUTER_API_KEY", "test-key"); vi.stubEnv("OPENROUTER_ATTESTED", "1"); };
const readyGem = () => { vi.stubEnv("HEALTH_CONTEXT_PROVIDER", "gemini"); vi.stubEnv("GEMINI_BILLING_ATTESTED", "1"); };
const run = (text: string, deps: Record<string, unknown>, user = ctx()) =>
  runOnboardingExtraction(text, NOW, { ...user, callsUsedThisSession: 0 }, deps as never);
const orOk = () => vi.fn(async () => OK);
const orFail = (e: Error = new ProviderHttpError(503, "no capacity")) => vi.fn(async () => { throw e; });
const sent = (m: ReturnType<typeof vi.fn>) => (m.mock.calls[0] as unknown as [{ payload: { text: string } }])[0].payload.text;
afterEach(() => vi.unstubAllEnvs());
describe("runOnboardingExtraction — local safety guard", () => {
  it.each([
    "I was diagnosed with Crohn's and I'm 34, 5'10, 165 lbs", "my doctor put me on mesalamine, I want to lose fat",
    "I'm allergic to peanuts, 28 years old, trying to build muscle", "I get rectal bleeding sometimes, otherwise 180 cm 80 kg",
    "I'm on Ozempic and want to lose 30 lb, 41, 5'7\", 210 lb", "started Wegovy last month, female, 38, 190 pounds",
    "Mounjaro has me eating less, I want to keep my weight", "on semaglutide, trying to build muscle",
    "my weight loss shots make me less hungry",
  ])("never calls either provider for: %s", async (text) => {
    const generateStructured = vi.fn(), generateOpenRouter = vi.fn(); readyOR(); readyGem();
    expect((await run(text, { generateStructured, generateOpenRouter })).status).toBe("blocked");
    expect(generateStructured).not.toHaveBeenCalled(); expect(generateOpenRouter).not.toHaveBeenCalled();
  });
  it("runs the guard even when caller skipped checking (defense in depth)", async () => {
    const generateOpenRouter = vi.fn();
    expect(await run("my gastroenterologist said my colitis is flaring", { generateOpenRouter }))
      .toEqual({ status: "blocked", reason: "allergy_or_condition" });
    expect(generateOpenRouter).not.toHaveBeenCalled();
  });
  it("clears ordinary body-stat and goal text with no health language", async () => {
    const generateOpenRouter = orOk(); readyOR();
    expect(await run("I'm 34, 5'10, 165 lbs, want to lose some fat", { generateOpenRouter }))
      .toEqual({ status: "ok", facts: OK, provider: "openrouter" });
    expect(generateOpenRouter).toHaveBeenCalledTimes(1);
    expect(sent(generateOpenRouter)).toContain("5'10, 165 lbs, want to lose some fat");
    expect(sent(generateOpenRouter)).not.toContain("34");
  });
});
describe("runOnboardingExtraction — no demographic field in payload", () => {
  const DEMO = "I'm a 34 year old woman who wants to lose fat";
  const noDemo = (s: string) => {
    expect(s).not.toMatch(/\b34\b/); expect(s).not.toMatch(/\bwoman\b/); expect(s).toContain("wants to lose fat");
  };
  it("redacts age/sex before payload build while fast path fills both", () => {
    noDemo(redactAgeAndSex(DEMO));
    expect(extractFastPath(DEMO, NOW)).toMatchObject({ sex: "female", birthYear: 1992 });
  });
  it("OpenRouter payload carries no age or sex", async () => {
    readyOR(); const generateOpenRouter = orOk();
    await run(DEMO, { generateOpenRouter });
    noDemo(sent(generateOpenRouter));
  });
  it("Gemini fallback payload carries no age or sex", async () => {
    readyOR(); readyGem(); const generateStructured = orOk();
    await run(DEMO, { generateStructured, generateOpenRouter: orFail() });
    const parts = (generateStructured.mock.calls[0] as unknown as [{ payload: { parts: { text: string }[] } }])[0].payload.parts;
    noDemo(parts.map((p) => p.text).join("\n"));
  });
  it("reply schema rejects sex/birthYear fields", () => {
    expect(onboardingModelFactsSchema.safeParse({ goal: "lose_fat", sex: "female", confidence: { goal: 0.9 } } as never).success)
      .toBe(false);
  });
  it.each([
    ["keeps surviving flags", ["vegetarian", "34"],
      { goal: "lose_fat", dietFlags: ["vegetarian"], confidence: { goal: 0.9, dietFlags: 0.8 } }],
    ["drops dietFlags and confidence when all leaky", ["34", "woman"], { goal: "lose_fat", confidence: { goal: 0.9 } }],
  ])("dietFlags leak: %s", async (_l, dietFlags, facts) => {
    readyOR();
    const leaky = onboardingModelFactsSchema.parse({ goal: "lose_fat", dietFlags, confidence: { goal: 0.9, dietFlags: 0.8 } });
    expect(await run(GOAL, { generateOpenRouter: vi.fn(async () => leaky) })).toEqual({ status: "ok", facts, provider: "openrouter" });
  });
});
describe("runOnboardingExtraction — provider selection", () => {
  it.each([
    ["asks OpenRouter first", true, false, orOk, { status: "ok", facts: OK, provider: "openrouter" }, 1, 0],
    ["falls back to Gemini on provider failure", true, true, orFail, { status: "ok", facts: OK, provider: "google" }, 1, 1],
    ["never falls back on schema rejection", true, false, () => orFail(new SchemaRejection("bad shape")), { status: "failed" }, 1, 0],
    ["uses Gemini directly when OpenRouter unconfigured", false, true, vi.fn, { status: "ok", facts: OK, provider: "google" }, 0, 1],
  ])("%s", async (_l, useOr, useGem, mkOr, exp, orC, gemC) => {
    if (useOr) readyOR(); if (useGem) readyGem();
    const generateOpenRouter = mkOr(), generateStructured = orOk();
    expect(await run(GOAL, { generateStructured, generateOpenRouter })).toEqual(exp);
    expect([generateOpenRouter.mock.calls.length, generateStructured.mock.calls.length]).toEqual([orC, gemC]);
  });
  it("charges budget twice for a fallback request (Sol r2 BLOCK)", async () => {
    readyOR(); readyGem(); const user = ctx(), generateOpenRouter = orFail(), generateStructured = orOk(), out = [];
    for (let i = 0; i < 3; i += 1) out.push((await run(GOAL, { generateStructured, generateOpenRouter }, user)).status);
    expect(out).toEqual(["ok", "ok", "budget_exceeded"]);
    expect([generateOpenRouter.mock.calls.length, generateStructured.mock.calls.length]).toEqual([3, 2]);
  });
});
describe("worthGeminiFallback", () => {
  it.each([
    ["provider failures", [new ProviderHttpError(503, "x"), new TypeError("fetch failed")], true],
    ["our own failures", [new SchemaRejection("x"), new Error("refused: not registered")], false],
  ])("%s -> %s", (_l, errs, exp) => { for (const e of errs) expect(worthGeminiFallback(e)).toBe(exp); });
});
describe("runOnboardingExtraction — session budget and retries", () => {
  it("refuses the 6th call with no I/O after 5 calls", async () => {
    readyOR(); const generateOpenRouter = orOk(), user = ctx(), out = [];
    for (let i = 0; i < ONBOARDING_MAX_MODEL_CALLS + 1; i += 1) out.push((await run(GOAL, { generateOpenRouter }, user)).status);
    expect(out).toEqual(["ok", "ok", "ok", "ok", "ok", "budget_exceeded"]);
    expect(generateOpenRouter).toHaveBeenCalledTimes(ONBOARDING_MAX_MODEL_CALLS);
  });
  it("sends exactly ONBOARDING_MAX_MODEL_CALLS real Gemini attempts across retries (Sol p0 BLOCK 5)", async () => {
    readyGem();
    const [{ generateStructured: real }, { spendAdmin }] = await Promise.all([
      import("@/lib/ai/adapter"), import("@/tests/ai/spend-admin"),
    ]);
    let sends = 0;
    const generateStructured = (args: Parameters<typeof real>[0]) =>
      real(args, { sleep: async () => {}, callGemini: async () => { sends += 1; throw new Error("boom"); } });
    const user = { ...ctx(), admin: spendAdmin([]) as never }, out = [];
    for (let i = 0; i < 3; i += 1) out.push((await run(GOAL, { generateStructured }, user)).status);
    expect(sends).toBe(ONBOARDING_MAX_MODEL_CALLS);
    expect(out).toEqual(["failed", "budget_exceeded", "budget_exceeded"]);
  });
  it("OpenRouter leg with refused retry does not fall back to Gemini", async () => {
    readyOR(); readyGem(); const user = ctx(), okFn = orOk();
    for (let i = 0; i < ONBOARDING_MAX_MODEL_CALLS - 1; i += 1) await run(GOAL, { generateOpenRouter: okFn }, user);
    let sends = 0;
    const generateOpenRouter = vi.fn(async (args: { beforeRetry?: () => Promise<boolean> }) => {
      sends += 1; if (args.beforeRetry && await args.beforeRetry()) sends += 1;
      throw new ProviderHttpError(503, "no capacity");
    });
    const generateStructured = orOk();
    expect(await run(GOAL, { generateOpenRouter, generateStructured }, user)).toEqual({ status: "budget_exceeded" });
    expect(sends).toBe(1); expect(generateStructured).not.toHaveBeenCalled();
  });
});
describe("the Gemini leg's provider schema", () => {
  it("converts to Gemini's structured-output subset", async () => {
    const [{ toGeminiSchema }, { onboardingModelFactsProviderSchema }] = await Promise.all([
      import("@/lib/ai/json-schema"), import("@/lib/coach/ui-blocks"),
    ]);
    expect(() => toGeminiSchema(onboardingModelFactsSchema)).toThrow(/additionalProperties/);
    const { properties } = toGeminiSchema(onboardingModelFactsProviderSchema) as {
      properties: { confidence: { properties: Record<string, unknown> } } };
    expect(Object.keys(properties.confidence.properties).sort()).toEqual(["activity", "cookingEffort", "dietFlags", "goal"]);
  });
});
