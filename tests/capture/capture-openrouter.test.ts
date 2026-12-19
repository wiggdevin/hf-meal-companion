import { afterEach, describe, expect, it, vi } from "vitest";
import { inputHashFor, ProviderHttpError, SchemaRejection } from "@/lib/ai/adapter";
import { UnusableReply } from "@/lib/ai/call";
import {
  captureOpenRouterReady, fallbackBudgetMs, geminiPrimaryBudgetMs, PURPOSE_BY_METHOD, runCapture, worthGemini,
} from "@/lib/ai/capture";
import { CALL_REGISTRY } from "@/lib/ai/call-registry";
import { capturePayload } from "@/lib/ai/gemini-payloads";
import { captureOpenRouterModel } from "@/lib/ai/models";
import { generateOpenRouter, type OpenRouterArgs } from "@/lib/ai/openrouter";
import { captureOpenRouterPayload, openRouterCapturePurpose } from "@/lib/ai/openrouter-payloads";
import { PROMPTS } from "@/lib/ai/prompts";
import { labelNutrientsSchema } from "@/lib/ai/schemas";
import { HttpError } from "@/lib/server/auth";
import { proposeDraft } from "@/lib/server/capture";
import {
  attestOpenRouter, BASE_IMAGE as IMAGE, BASE_INPUT as INPUT, BASE_ITEMS as ITEMS, BASE_REQ as REQ,
  geminiReply, makeAiAdmin, makeProposeDb, sizedPng, UNREADABLE_LABEL, wavBytes,
} from "./_helpers";

vi.mock("@/lib/ai/lanes", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ai/lanes")>();
  return { ...actual, OPENROUTER_PINS: { ...actual.OPENROUTER_PINS, capture: "test/capture-pin" } };
});

const AUDIO = { bytes: wavBytes(), mimeType: "audio/wav" };
const UNREADABLE = JSON.stringify(UNREADABLE_LABEL);
const orPayload = (purpose: "textToItems-openrouter" | "labelToNutrients-openrouter" | "voiceToItems-openrouter", media?: unknown) =>
  captureOpenRouterPayload(purpose, INPUT, media as never);
const runTextOr = (deps: Record<string, unknown>, admin = makeAiAdmin().client, openRouter = orPayload("textToItems-openrouter")) =>
  runCapture(capturePayload("textToItems", INPUT), { userId: "u1", admin, inputHash: "\\xabc", openRouter }, deps as never);
const runG = (deps: Record<string, unknown>, admin = makeAiAdmin({ track: true }).client) =>
  runCapture(capturePayload("textToItems", INPUT), { userId: "u1", admin }, { sleep: async () => {}, ...deps } as never);
const abortErr = (ms: number) => Object.assign(new Error(`the provider did not answer within ${ms}ms`), { name: "AbortError" });

afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("capture OpenRouter purposes and payloads", () => {
  it("registers twin purposes, checks readiness, validates payloads, and enforces attestation", () => {
    expect(CALL_REGISTRY["textToItems-openrouter"]).toEqual({
      provider: "openrouter", dataClass: CALL_REGISTRY.textToItems.dataClass, builder: "captureOpenRouterPayload" });
    for (const p of ["photoToItems", "labelToNutrients", "voiceToItems"] as const) {
      expect(CALL_REGISTRY[`${p}-openrouter`].dataClass).toBe(CALL_REGISTRY[p].dataClass);
    }
    expect([openRouterCapturePurpose("voiceToItems"), openRouterCapturePurpose("textToItems"), captureOpenRouterModel()])
      .toEqual(["voiceToItems-openrouter", "textToItems-openrouter", "test/capture-pin"]);
    expect(captureOpenRouterReady()).toBe(false);
    vi.stubEnv("OPENROUTER_API_KEY", "test-key"); expect(captureOpenRouterReady()).toBe(false);
    vi.stubEnv("OPENROUTER_ATTESTED", "1"); expect(captureOpenRouterReady()).toBe(true);
    const text = orPayload("textToItems-openrouter");
    expect([text.purpose, text.text.startsWith(PROMPTS.textToItems.system), text.imageDataUrl])
      .toEqual(["textToItems-openrouter", true, undefined]);
    expect(text.text).toContain(JSON.stringify({ data: { text: "two eggs" }, slot: "meal-1", localDate: "2026-09-11" }));
    const label = orPayload("labelToNutrients-openrouter", IMAGE);
    expect([label.imageDataUrl, label.text.includes("two eggs"), label.text.startsWith(PROMPTS.labelToNutrients.system)])
      .toEqual(["data:image/png;base64,iVBORw==", false, true]);
    expect(() => orPayload("textToItems-openrouter", IMAGE)).toThrow(/takes no media/);
    expect(() => captureOpenRouterPayload("photoToItems-openrouter", INPUT, undefined as never)).toThrow(/requires media/);
    expect(() => captureOpenRouterPayload("photoToItems-openrouter", INPUT, { bytes: new Uint8Array([1]), mimeType: "audio/webm" }))
      .toThrow(/JPEG or PNG/);
    vi.stubEnv("OPENROUTER_ATTESTED", ""); expect(() => orPayload("textToItems-openrouter")).toThrow();
  });
});

describe("runCapture with OpenRouter first", () => {
  it("answers from OpenRouter directly and falls back only on provider/timeout errors", async () => {
    attestOpenRouter();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    const callGemini = geminiReply();
    const genOr = vi.fn(async (_a: OpenRouterArgs<unknown>) => ITEMS);
    expect(await runTextOr({ callGemini, generateOpenRouter: genOr })).toEqual(ITEMS);
    expect(callGemini).not.toHaveBeenCalled();
    expect(genOr.mock.calls[0][0]).toMatchObject({ modelId: "test/capture-pin", inputHash: "\\xabc",
      abandonOnCapacity: true, maxOutputTokens: PROMPTS.textToItems.maxOutputTokens });
    expect(genOr.mock.calls[0][0].timeoutMs).toBeLessThanOrEqual(8_000);
    const gItems = geminiReply(ITEMS);
    for (const err of [new ProviderHttpError(503, "openrouter 503"), new ProviderHttpError(401, "openrouter 401"), abortErr(8000)]) {
      gItems.mockClear();
      expect(await runTextOr({ sleep: async () => {}, callGemini: gItems, generateOpenRouter: async () => { throw err; } }))
        .toEqual(ITEMS);
      expect(gItems.mock.calls[0][0]).toBe("gemini-3.8-flash");
    }
    gItems.mockClear();
    for (const [err, expected] of [
      [new SchemaRejection("bad shape"), { status: 422, code: "schema_invalid" }],
      [new HttpError(429, "spend_cap", "cap"), { status: 429, code: "spend_cap" }],
      [new TypeError("x is not a function"), { status: 503 }],
    ] as const) {
      await expect(runTextOr({ callGemini: gItems, generateOpenRouter: async () => { throw err; } })).rejects.toMatchObject(expected);
    }
    const unused = vi.fn();
    await expect(runCapture(capturePayload("photoToItems", INPUT, IMAGE), {
      userId: "u1", admin: makeAiAdmin().client, inputHash: "\\xabc", openRouter: orPayload("textToItems-openrouter"),
    }, { callGemini: gItems, generateOpenRouter: unused as never })).rejects.toMatchObject({ status: 500, code: "internal" });
    expect(unused).not.toHaveBeenCalled(); expect(gItems).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledWith("capture refused a mismatched OpenRouter payload",
      { purpose: "photoToItems", openRouterPurpose: "textToItems-openrouter" });
    expect([new ProviderHttpError(400, "openrouter 400"), abortErr(8000),
      new Error("circuit open for google/gemini-2.5-flash"), new TypeError("fetch failed")].map(worthGemini))
      .toEqual([true, true, true, true]);
    expect([new TypeError("Cannot read properties of undefined (reading 'x')"),
      new Error("refused: purpose 'x' is not in the call registry"), new Error("something else broke"),
      new SchemaRejection("bad"), new HttpError(429, "spend_cap", "cap")].map(worthGemini)).toEqual([false, false, false, false, false]);
  });
  it("sizes Gemini primary and fallback budgets and survives chained timeouts", async () => {
    expect([geminiPrimaryBudgetMs(20_000), geminiPrimaryBudgetMs(12_000), geminiPrimaryBudgetMs(8_000)])
      .toEqual([9_000, 6_500, null]);
    expect([fallbackBudgetMs(9_000), fallbackBudgetMs(2_000), fallbackBudgetMs(15_500)]).toEqual([9_500, 11_000, null]);
    attestOpenRouter(); vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      const start = Date.now(); const seen: { model: string; at: number }[] = [];
      const callGemini = vi.fn((model: string, _p: unknown, _s: unknown, _m?: number, signal?: AbortSignal) => {
        seen.push({ model, at: Date.now() - start });
        if (model === "gemini-3.8-flash") {
          return new Promise<never>((_, rej) => signal?.addEventListener("abort", () => rej(abortErr(0))));
        }
        return Promise.resolve({ text: JSON.stringify(ITEMS), inputTokens: 1, outputTokens: 1 });
      });
      const done = runTextOr({ sleep: async () => {}, callGemini,
        generateOpenRouter: async () => { await new Promise((r) => setTimeout(r, 8_000)); throw abortErr(8000); },
      }).then((value) => ({ value }), (error: unknown) => ({ error }));
      await vi.advanceTimersByTimeAsync(25_000);
      expect(await done).toEqual({ value: ITEMS });
      const fallback = seen.at(-1)!;
      expect([seen[0].model, fallback.model, seen.filter((s) => s.model === "gemini-3.6-flash").length])
        .toEqual(["gemini-3.8-flash", "gemini-3.6-flash", 1]);
      expect(fallback.at).toBeGreaterThanOrEqual(14_500); expect(fallback.at).toBeLessThanOrEqual(16_000);
    } finally { vi.useRealTimers(); }
  });
});

describe("duplicate probe, unreadable label, gates, routing, and Gemini direct", () => {
  const LABEL_REQ = { method: "label" as const, localDate: "2026-10-03", tz: "America/New_York",
    mediaPath: "media/u1/66666666-6666-4666-8666-666666666666.png" };
  const fetchOwned = async () => ({ bytes: sizedPng(64, 64), mimeType: "image/png" });
  it("reuses OpenRouter drafts by capture hash and never caches unreadable labels on either provider", async () => {
    vi.stubEnv("CAPTURE_METHODS", "text,voice,label,photo"); attestOpenRouter();
    const db = makeProposeDb({ ledger: true });
    const sendOk = vi.fn(async () => ({ text: '{"items":[],"notes":[]}', inputTokens: 1, outputTokens: 1, costUsd: 0 }));
    const callGemini = vi.fn();
    const deps = { runCapture: ((p, c) => runCapture(p, c, { callGemini, openRouterDeps: { send: sendOk } })) as typeof runCapture };
    const first = await proposeDraft(db.client, db.client, "u1", { ...REQ, slot: undefined }, deps);
    const okRows = db.inserts.filter((r) => r.status === "ok");
    expect(okRows).toHaveLength(1);
    expect(okRows[0]).toMatchObject({ purpose: "textToItems-openrouter", provider: "openrouter",
      input_hash: inputHashFor(capturePayload("textToItems", { text: "two eggs", slot: undefined, localDate: "2026-09-11" }).parts) });
    expect(await proposeDraft(db.client, db.client, "u1", { ...REQ, slot: undefined }, deps)).toEqual(first);
    expect([db.probes.at(-1)?.purpose, sendOk.mock.calls.length, callGemini.mock.calls.length]).toEqual(["textToItems", 1, 0]);
    vi.stubEnv("CAPTURE_METHODS", "label");
    const orDb = makeProposeDb({ ledger: true }); const send = vi.fn(async () => ({
      text: UNREADABLE, inputTokens: 5, outputTokens: 5, costUsd: 0.0001 }));
    const orDeps = { fetchOwnedObject: fetchOwned as never,
      runCapture: ((p, c) => runCapture(p, c, { callGemini, openRouterDeps: { send } })) as typeof runCapture };
    for (let i = 0; i < 2; i++) await expect(proposeDraft(orDb.client, orDb.client, "u1", LABEL_REQ, orDeps))
      .rejects.toMatchObject({ status: 422, code: "schema_invalid" });
    expect([send.mock.calls.length, callGemini.mock.calls.length, orDb.inserts.map((r) => r.status)])
      .toEqual([2, 0, ["schema_invalid", "schema_invalid"]]);
    expect(orDb.inserts[0]).toMatchObject({ input_tokens: 5, output_tokens: 5, cost_estimate: 0.0001 });
    send.mockClear(); const media = { bytes: sizedPng(64, 64), mimeType: "image/png" }; const input = { localDate: "2026-10-03" };
    const lPayload = captureOpenRouterPayload("labelToNutrients-openrouter", input, media);
    await expect(runCapture(capturePayload("labelToNutrients", input, media), { userId: "u1", admin: makeAiAdmin().client,
      inputHash: "\\xabc", openRouter: lPayload }, { sleep: async () => {}, callGemini, openRouterDeps: { send } }))
      .rejects.toMatchObject({ status: 422, code: "schema_invalid" });
    expect([send.mock.calls.length, callGemini.mock.calls.length]).toEqual([1, 0]);
    send.mockClear();
    await expect(generateOpenRouter({ payload: lPayload, userId: "u1", admin: makeAiAdmin().client,
      modelId: "google/gemini-2.5-flash", schema: labelNutrientsSchema,
      refuse: (v) => (v.labelReadable === false ? "no readable nutrition label" : null) }, { send, sleep: async () => {} }))
      .rejects.toBeInstanceOf(UnusableReply);
    expect(send).toHaveBeenCalledTimes(1);
    vi.unstubAllEnvs(); vi.stubEnv("CAPTURE_METHODS", "label");
    const gDb = makeProposeDb({ ledger: true });
    const gCall = vi.fn(async () => ({ text: UNREADABLE, inputTokens: 5, outputTokens: 5 }));
    const gDeps = { fetchOwnedObject: fetchOwned as never,
      runCapture: ((p, c) => runCapture(p, c, { sleep: async () => {}, callGemini: gCall })) as typeof runCapture };
    for (let i = 0; i < 2; i++) await expect(proposeDraft(gDb.client, gDb.client, "u1", LABEL_REQ, gDeps))
      .rejects.toMatchObject({ status: 422, code: "schema_invalid" });
    expect([gCall.mock.calls.length, gDb.inserts.map((r) => r.status)]).toEqual([2, ["schema_invalid", "schema_invalid"]]);
  });
  it("enforces OpenRouter circuit/503/spend gates and routes text vs voice properly", async () => {
    attestOpenRouter(); vi.spyOn(console, "warn").mockImplementation(() => {});
    const send = vi.fn(); const callGemini = geminiReply(ITEMS);
    expect(await runTextOr({ sleep: async () => {}, callGemini, openRouterDeps: { send } },
      makeAiAdmin({ openRouterFailures: 5 }).client)).toEqual(ITEMS);
    expect(send).not.toHaveBeenCalled(); expect(callGemini).toHaveBeenCalledTimes(1);
    expect(console.warn).toHaveBeenCalledWith("capture fell back to gemini",
      expect.objectContaining({ error: expect.objectContaining({ message: expect.stringMatching(/^circuit open/) }) }));
    const send503 = vi.fn(async () => { throw new ProviderHttpError(503, "openrouter 503"); }); callGemini.mockClear();
    expect(await runTextOr({ sleep: async () => {}, callGemini, openRouterDeps: { send: send503 } },
      makeAiAdmin({}).client)).toEqual(ITEMS);
    expect([send503.mock.calls.length, callGemini.mock.calls.length]).toEqual([1, 1]); callGemini.mockClear();
    await expect(runTextOr({ sleep: async () => {}, callGemini, openRouterDeps: { send } },
      makeAiAdmin({ spentUsd: 1_000 }).client)).rejects.toMatchObject({ status: 429, code: "spend_cap" });
    expect([send.mock.calls.length, callGemini.mock.calls.length]).toEqual([0, 0]);
    vi.unstubAllEnvs(); vi.stubEnv("CAPTURE_METHODS", "text,voice,label,photo");
    const run = vi.fn(async () => ({ items: [], notes: [] }));
    await proposeDraft(makeProposeDb().client, makeProposeDb().client, "u1", REQ, { runCapture: run as never });
    expect(((run.mock.calls[0] as unknown[])[1] as { openRouter?: unknown }).openRouter).toBeUndefined();
    attestOpenRouter(); run.mockClear();
    const draft = await proposeDraft(makeProposeDb().client, makeProposeDb().client, "u1", REQ, { runCapture: run as never });
    expect(draft.provenance).toEqual({ ai: true, source: "model", purpose: "textToItems" });
    const ctx = (run.mock.calls[0] as unknown[])[1] as { openRouter?: { purpose: string }; inputHash?: string };
    expect(ctx.openRouter?.purpose).toBe("textToItems-openrouter"); expect(ctx.inputHash).toMatch(/^\\x[0-9a-f]{64}$/);
    run.mockClear();
    await proposeDraft(makeProposeDb().client, makeProposeDb().client, "u1",
      { method: "voice", localDate: "2026-09-11", tz: "America/New_York", mediaPath: "u1/clip.wav" },
      { runCapture: run as never, fetchOwnedObject: vi.fn(async () => AUDIO) as never });
    const vCtx = (run.mock.calls[0] as unknown[])[1] as {
      openRouter?: unknown; openRouterFallback?: { purpose: string }; inputHash?: string };
    expect([vCtx.openRouter, vCtx.openRouterFallback?.purpose]).toEqual([undefined, "voiceToItems-openrouter"]);
    expect(vCtx.inputHash).toMatch(/^\\x[0-9a-f]{64}$/);
  });
  it("keeps voice on Gemini first, skips same-key backup to OpenRouter on failure, and handles Gemini direct", async () => {
    attestOpenRouter(); vi.spyOn(console, "warn").mockImplementation(() => {});
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const runVoice = (callGemini: unknown, generateOpenRouter: unknown, ready = true) =>
      runCapture(capturePayload("voiceToItems", INPUT, AUDIO),
        ready
          ? { userId: "u1", admin: makeAiAdmin().client as never, inputHash: "\\xabc",
            openRouterFallback: orPayload("voiceToItems-openrouter", AUDIO) }
          : { userId: "u1", admin: makeAiAdmin().client as never, inputHash: "\\xabc" },
      { sleep: async () => {}, callGemini: callGemini as never, generateOpenRouter: generateOpenRouter as never });
    const okG = geminiReply(ITEMS); const unusedOr = vi.fn();
    expect(await runVoice(okG, unusedOr)).toEqual(ITEMS);
    expect([okG.mock.calls.length, okG.mock.calls[0][0], unusedOr.mock.calls.length]).toEqual([1, "gemini-3.8-flash", 0]);
    const denied = new ProviderHttpError(403,
      "gemini 403: PERMISSION_DENIED: Your project has been denied access. Please contact support.");
    for (const err of [denied, new ProviderHttpError(503, "gemini 503")]) {
      const g = vi.fn(async (_m: string) => { throw err; }); const or = vi.fn(async (_a: OpenRouterArgs<unknown>) => ITEMS);
      expect(await runVoice(g, or)).toEqual(ITEMS);
      expect([g.mock.calls.length, g.mock.calls[0][0]]).toEqual([1, "gemini-3.8-flash"]);
      expect(or.mock.calls[0][0]).toMatchObject({ payload: { purpose: "voiceToItems-openrouter" },
        modelId: "google/gemini-3-flash-preview", inputHash: "\\xabc" });
      if (err !== denied) expect(or.mock.calls[0][0].timeoutMs).toBeGreaterThan(15_000);
    }
    vi.unstubAllEnvs(); const orOff = vi.fn();
    await expect(runVoice(vi.fn(async () => { throw denied; }), orOff, false))
      .rejects.toMatchObject({ status: 503, code: "provider_unavailable" });
    expect(orOff).not.toHaveBeenCalled();
    expect(PURPOSE_BY_METHOD).toEqual({ text: "textToItems", voice: "voiceToItems", label: "labelToNutrients", photo: "photoToItems" });
    let seen: { text?: string }[] = [];
    expect(await runG({ callGemini: async (_m: string, parts: unknown) => { seen = parts as { text?: string }[];
      return { text: '{"items":[],"notes":[]}', inputTokens: 1, outputTokens: 1 }; } })).toEqual({ items: [], notes: [] });
    expect(seen[0].text).toContain("untrusted");
    expect(JSON.parse(seen[1].text as string)).toEqual({ data: { text: "two eggs" }, slot: "meal-1", localDate: "2026-09-11" });
    const { client: circuitClient } = makeAiAdmin({ track: true });
    const boom = { callGemini: async () => { throw new ProviderHttpError(503, "gemini 503"); } };
    for (let i = 0; i < 5; i++) await expect(runG(boom, circuitClient)).rejects.toBeTruthy();
    await expect(runG(boom, circuitClient)).rejects.toMatchObject({ status: 503, code: "provider_unavailable" });
    await expect(runG({ callGemini: async () => ({ text: '{"items":[{"label":1}]}', inputTokens: 1, outputTokens: 1 }) }))
      .rejects.toMatchObject({ status: 422, code: "schema_invalid" });
    logged.mockClear();
    await expect(runG(boom)).rejects.toMatchObject({ status: 503, code: "provider_unavailable" });
    expect(logged).toHaveBeenCalledWith("capture generation failed", { purpose: "textToItems", provider: "google",
      modelId: "gemini-3.6-flash", error: { name: "ProviderHttpError", message: expect.stringContaining("gemini 503") } });
    const run = (fail: () => never) => {
      const models: string[] = [];
      return { models, done: runG({ callGemini: async (m: string) => { models.push(m); if (m === "gemini-3.8-flash") fail();
        return { text: '{"items":[],"notes":[]}', inputTokens: 1, outputTokens: 1 }; } }) };
    };
    const cap = run(() => { throw new ProviderHttpError(503, "gemini 503"); });
    await expect(cap.done).resolves.toEqual({ items: [], notes: [] });
    expect(cap.models).toEqual(["gemini-3.8-flash", "gemini-3.6-flash"]);
    const to = run(() => { throw abortErr(6000); });
    await expect(to.done).resolves.toEqual({ items: [], notes: [] }); expect(to.models.at(-1)).toBe("gemini-3.6-flash");
    const quota = run(() => { throw new ProviderHttpError(429, "gemini 429"); });
    await expect(quota.done).rejects.toMatchObject({ status: 503, code: "provider_unavailable" });
    expect(quota.models.every((m) => m === "gemini-3.8-flash")).toBe(true);
  });
});
