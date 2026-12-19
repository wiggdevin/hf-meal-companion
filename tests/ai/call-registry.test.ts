/** Phase 13 §2, §3.3: call registry, provider boundary, lookup grounding, and runtime packaging. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import nextConfig from "../../next.config";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => ({}) }));
import * as adapter from "@/lib/ai/adapter";
import { callModel, CallRefused } from "@/lib/ai/call";
import { CALL_REGISTRY, CLEARED, callRefusal, isCleared, type CallSite } from "@/lib/ai/call-registry";
import { generateGrounded } from "@/lib/ai/gemini-grounded";
import * as geminiBuilders from "@/lib/ai/gemini-payloads";
import { filterGroundedAnswer, REDACTED, type GroundingMetadata } from "@/lib/ai/lookup-grounding";
import * as openRouterBuilders from "@/lib/ai/openrouter-payloads";
import * as jevBuilders from "@/lib/ai/payloads";
import { systemOne } from "@/lib/ai/typesafe";
import { sourceFiles, stripComments } from "./_helpers";

const payloads = { ...jevBuilders, ...geminiBuilders, ...openRouterBuilders };
const registry = CALL_REGISTRY as Record<string, CallSite>;
const TRANSPORTS: Readonly<Record<string, string>> = {
  "lib/ai/adapter.ts": "the Gemini structured transport and the Files API upload and delete",
  "lib/ai/gemini-grounded.ts": "the Gemini googleSearch-grounded transport for the lookup lane",
  "lib/ai/typesafe.ts": "the TypeSafe System One (Jev) transport: its host and key",
  "lib/ai/openrouter.ts": "the OpenRouter chat-completions transport: its host and key",
  "lib/ai/provider-env.ts": "reports whether TYPESAFE_API_KEY/OPENROUTER_API_KEY are set, so callers never read them",
  "lib/ai/gemini-config.ts": "the SDK's ThinkingLevel enum for the generateContent config",
};
const DEV_TRANSPORTS: Readonly<Record<string, string>> = {
  "scripts/ai-canary.ts": "the Gemini SDK canary probe: one direct generateContent call to check the pinned model",
  "scripts/debug/gemini-schema-probe.ts": "a manual probe of Gemini's schema support, run by hand",
  "scripts/coach-live-check.ts": "checks that GEMINI_API_KEY and TYPESAFE_API_KEY are set before a live check",
  "scripts/eval/coach-streak-harness.ts": "checks that GEMINI_API_KEY and TYPESAFE_API_KEY are set before the streak eval",
  "scripts/eval/jev-facets.ts": "loads TYPESAFE_API_KEY for the facet evaluator's refresh run",
  "scripts/eval/jev-facets/cache.ts": "records the raw Jev envelope by matching the System One URL in a fetch wrapper",
  "scripts/model-freshness.ts": "lists Gemini and Jev model names (no user content) to compare against lib/ai/lanes.ts pins",
  "scripts/openrouter-live-check.ts": "one real OpenRouter structured call, run by hand, with OPENROUTER_API_KEY",
};
const PROVIDER = new RegExp(
  String.raw`\bimport\s+(?!type\s)[^;]*?from\s*["']@google\/genai["']|\b(?:require|import)\s*\(\s*["']@google\/genai["']`
  + String.raw`|new\s+GoogleGenAI\b|api\.typesafe\.ai|openrouter\.ai|generativelanguage\.googleapis\.com`
  + String.raw`|\b(?:GEMINI|TYPESAFE|OPENROUTER)_API_KEY\b`,
);
const CONNECTS = /new\s+GoogleGenAI\b|api\.typesafe\.ai|openrouter\.ai/;
const RETIRED = /api\.deepseek\.com|\bDEEPSEEK_API_KEY\b|\bdeepseekJson\b|nousresearch\.com|\bNOUS_(?:API_KEY|BASE_URL)\b|\bnousCall\b/;
const LEDGER_WRITE = /\.from\(\s*["']ai_calls["']\s*\)\s*\.(?:insert|upsert|update)\s*\(/;
const RUNTIME = [...["app", "lib", "components"].flatMap((d) => sourceFiles(d)), "middleware.ts"].sort();
const SCRIPTS = sourceFiles("scripts").sort();

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
describe("the call registry & provider boundary (Phase 13 §2)", () => {
  it("validates every registered entry, builder coverage, clearance table, and refusals", () => {
    for (const [purpose, site] of Object.entries(registry)) {
      expect(Object.keys(CLEARED), purpose).toContain(site.provider);
      expect(["D0", "D1", "D2"], purpose).toContain(site.dataClass);
      expect(isCleared(site.provider, site.dataClass), purpose).toBe(true);
      expect(typeof (payloads as Record<string, unknown>)[site.builder], purpose).toBe("function");
    }
    const named = new Set(Object.values(registry).map((s) => s.builder));
    const orphan = Object.entries(payloads)
      .filter(([n, v]) => typeof v === "function" && /Payload$/.test(n) && !["mintPayload", "isMintedPayload"].includes(n))
      .map(([n]) => n).filter((n) => !named.has(n));
    expect(orphan).toEqual([]);
    expect(CLEARED).toEqual({ google: ["D0", "D1", "D2"], typesafe: ["D0", "D1"], openrouter: ["D0", "D1", "D2"] });
    expect([callRefusal("coach-intent", "typesafe"), callRefusal("coach", "google")]).toEqual([null, null]);
    expect(callRefusal("made-up", "typesafe")).toMatch(/not in the call registry/);
    expect(callRefusal("coach", "typesafe")).toMatch(/registered for google/);
    expect(callRefusal("toString", "typesafe")).toMatch(/not in the call registry/);
    expect(callRefusal("coach-dictation-live", "google")).toMatch(/not in the call registry/);
    expect(callRefusal("x", "typesafe", { x: { provider: "typesafe", dataClass: "D2", builder: "b" } } as const))
      .toMatch(/not cleared for D2/);
  });
  it("refuses unbuilt payloads across callModel, adapters, and systemOne before any I/O", async () => {
    const [send, ledger, callGemini, callGeminiGrounded, fetchMock] = Array.from({ length: 5 }, () => vi.fn());
    const [adminA, adminB] = [{ from: vi.fn() }, { from: vi.fn() }];
    await expect(callModel({
      payload: { purpose: "coach" }, provenance: geminiBuilders.geminiProvenance,
      target: () => ({ provider: "google", model: "m", sdkVersion: "1" }), ledger, inputHash: () => "h",
      transport: { send }, accept: (r) => r, price: () => 0, maxAttemptCostUsd: () => 0,
      policy: { attempts: 1, budgetMs: 100, attemptMs: 100, backoffMs: [], retryable: () => false },
    })).rejects.toThrow(CallRefused);
    const forged = (purpose: string) => ({ purpose, parts: [{ text: "hi" }] }) as never;
    await expect(adapter.generateStructured({ payload: forged("coach"), userId: "u1",
      schema: z.object({ ok: z.boolean() }), admin: adminA as never }, { callGemini }))
      .rejects.toThrow(/not made by this purpose's payload builder/);
    await expect(generateGrounded({ payload: forged("lookup"), userId: "u1", admin: adminB as never, timeoutMs: 1_000 },
      { callGeminiGrounded })).rejects.toThrow(/not made by this purpose's payload builder/);
    vi.stubEnv("TYPESAFE_API_KEY", "k");
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await expect(systemOne({ purpose: "coach-verify", state: {}, questions: {} } as never, { userId: "u1" })).resolves.toBeNull();
    for (const fn of [send, ledger, callGemini, adminA.from, callGeminiGrounded, adminB.from, fetchMock]) {
      expect(fn).not.toHaveBeenCalled();
    }
  });
  it("enforces provider boundary, callModel routing, ledger exclusivity, private transports, and no retired providers", () => {
    expect(RUNTIME.filter((f) => PROVIDER.test(stripComments(f)))).toEqual(Object.keys(TRANSPORTS).sort());
    expect(SCRIPTS.filter((f) => PROVIDER.test(stripComments(f)))).toEqual(Object.keys(DEV_TRANSPORTS).sort());
    expect(Object.entries({ ...TRANSPORTS, ...DEV_TRANSPORTS }).filter(([, w]) => w.trim().length < 20).map(([f]) => f)).toEqual([]);
    const connecting = Object.keys(TRANSPORTS).filter((f) => CONNECTS.test(stripComments(f)));
    expect(connecting.length).toBeGreaterThan(0);
    expect(connecting.filter((f) => !/\bcallModel\s*\(/.test(stripComments(f)))).toEqual([]);
    expect(RUNTIME.filter((f) => LEDGER_WRITE.test(stripComments(f)))).toEqual(["lib/ai/call-ledger.ts"]);
    for (const raw of ["geminiCall", "uploadToFiles", "deleteFromFiles"]) expect(raw in adapter, raw).toBe(false);
    expect([...RUNTIME, ...SCRIPTS].filter((f) => RETIRED.test(stripComments(f)))).toEqual([]);
  });
});
describe("filterGroundedAnswer (Phase 13 §3.3) & runtime packaging", () => {
  const seg = (t: string, tok: string, idxs: number[]) => {
    const startIndex = t.indexOf(tok);
    return { segment: { startIndex, endIndex: startIndex + tok.length }, groundingChunkIndices: idxs };
  };
  it("keeps cited numeric claims, redacts uncited/out-of-range/linkless ones, deduplicates sources, preserves prose", () => {
    const t1 = "This has 5g of protein and 200 calories.";
    const o1 = filterGroundedAnswer(t1, {
      groundingChunks: [{ web: { uri: "https://example.com/a", title: "Example A" } }],
      groundingSupports: [seg(t1, "5g", [0])], webSearchQueries: ["food nutrition lookup"],
    });
    expect([o1.text.includes("5g"), o1.text.includes("200"), o1.text.includes(REDACTED), o1.webSearchQueries])
      .toEqual([true, false, true, 1]);
    expect(o1.sources).toEqual([{ uri: "https://example.com/a", title: "Example A" }]);
    const oNull = filterGroundedAnswer("It has 5g of protein and 200 calories.", null);
    expect(oNull.text).not.toMatch(/5|200/);
    expect(oNull).toMatchObject({ sources: [], webSearchQueries: 0 });
    const t2 = "About 300mg of sodium.";
    const cases: [GroundingMetadata, boolean][] = [
      [{ groundingChunks: [{ web: { uri: "https://example.com/a", title: null } }],
        groundingSupports: [seg(t2, "300mg", [])], webSearchQueries: [] }, true],
      [{ groundingChunks: [{ web: { uri: "https://example.com/a", title: "A" } }],
        groundingSupports: [seg(t2, "300mg", [7])], webSearchQueries: ["q1"] }, true],
      [{ groundingChunks: [{ web: { uri: "", title: "A" } }, { web: null }],
        groundingSupports: [seg(t2, "300mg", [0, 1])], webSearchQueries: ["q1"] }, false],
    ];
    for (const [meta, needRedacted] of cases) {
      const o = filterGroundedAnswer(t2, meta);
      expect([o.text.includes("300"), o.sources]).toEqual([false, []]);
      if (needRedacted) expect(o.text).toContain(REDACTED);
    }
    const t3 = "5g protein and 10g fat.";
    const o3 = filterGroundedAnswer(t3, {
      groundingChunks: [{ web: { uri: "https://example.com/a", title: "A" } }],
      groundingSupports: [seg(t3, "5g", [0]), seg(t3, "10g", [0])], webSearchQueries: ["q1", "q2"],
    });
    expect([o3.text.includes("5g"), o3.text.includes("10g"), o3.sources.length, o3.webSearchQueries]).toEqual([true, true, 1, 2]);
    expect(filterGroundedAnswer("This is a plant-based snack bar.", null).text).toBe("This is a plant-based snack bar.");
  });
  it("bundles @google/genai so Vercel never resolves it from /var/task at runtime", () => {
    expect(nextConfig.serverExternalPackages ?? []).not.toContain("@google/genai");
  });
});
