import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/server/auth";
import { withSpendRpc } from "@/tests/ai/spend-admin";
import {
  assertPinnedSdk, GEMINI_COACH, GEMINI_FLASH, generateStructured, inputHashFor,
  installedGenai, MODELS, PINNED_GENAI_MAJOR, ProviderHttpError,
} from "./adapter";
import { generateGrounded } from "./gemini-grounded";
import { lookupPayload, weeklyReviewPayload } from "./gemini-payloads";
import { LANES } from "./lanes";
import { estimateCostUsd } from "./models";
import { fakeAdmin, hang, itemSchema as schema, makePayload as P, mockRpcSpy, noSleep,
  okResult } from "@/tests/helpers/coloc/lib/ai/_harness";

const args = (admin: unknown, over: Record<string, unknown> = {}) =>
  ({ payload: P("textToItems", []), userId: "u1", schema, admin: admin as never, ...over });
const gArgs = (admin: unknown, over: Record<string, unknown> = {}) =>
  ({ payload: lookupPayload("Wheat Thins"), userId: "u1", admin: admin as never, timeoutMs: 8_000, ...over });
const runStruct = (admin: unknown, deps: Record<string, unknown>, over: Record<string, unknown> = {}) =>
  generateStructured(args(admin, over), { sleep: noSleep, ...deps });
const gOk = (text: string, q: readonly string[] = [], inT = 10, outT = 20) =>
  async () => ({ text, groundingMetadata: { webSearchQueries: [...q] }, inputTokens: inT, outputTokens: outT });

describe("MODELS & assertPinnedSdk", () => {
  it("pins every purpose to a literal id with no 'latest' alias", () => {
    expect(MODELS).toEqual({
      voiceToItems: GEMINI_FLASH, photoToItems: GEMINI_FLASH, labelToNutrients: GEMINI_FLASH,
      textToItems: GEMINI_FLASH, coach: GEMINI_COACH, weeklyReview: GEMINI_COACH,
      "coach-transcribe": GEMINI_FLASH, lookup: GEMINI_FLASH,
      "photoToIdeas-gemini": LANES.plan.fallback, "documentToPlan-gemini": LANES.plan.fallback,
      "onboarding-extract": GEMINI_FLASH, "social-text-moderation": GEMINI_FLASH, "social-vision-moderation": GEMINI_FLASH,
    });
    for (const id of Object.values(MODELS)) expect(id).not.toMatch(/latest|^\$\{|process\.env/);
  });

  it("checks installed SDK major against pin", () => {
    expect(() => assertPinnedSdk(() => ({ version: `${PINNED_GENAI_MAJOR}.9.9`, major: PINNED_GENAI_MAJOR }))).not.toThrow();
    expect(() => assertPinnedSdk(() => ({ version: "3.0.0", major: 3 })))
      .toThrow("@google/genai major 3 is installed; Phase 0 pins major 2");
    expect(installedGenai().version).toMatch(/^\d+\.\d+\.\d+/);
    expect(installedGenai().major).toBe(PINNED_GENAI_MAJOR);
  });
});

describe("generateStructured", () => {
  beforeEach(() => { vi.unstubAllEnvs(); });

  it("validates JSON and writes one ok ai_calls row", async () => {
    const { client, calls } = fakeAdmin();
    const out = await runStruct(client, { callGemini: okResult({ items: [{ name: "Egg", grams: 100 }] }, 12, 20) },
      { payload: P("textToItems", [{ text: "two eggs" }]) });
    expect(out).toEqual({ items: [{ name: "Egg", grams: 100 }] });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ user_id: "u1", purpose: "textToItems", provider: "google",
      model_id: "gemini-3.8-flash", status: "ok", input_tokens: 12, output_tokens: 20 });
    expect(calls[0].sdk_version).toMatch(/^\d+\.\d+\.\d+/);
    expect(typeof calls[0].latency_ms).toBe("number");
  });

  it("retries twice, then succeeds with one ok row", async () => {
    const { client, calls } = fakeAdmin();
    const callGemini = vi.fn().mockRejectedValueOnce(new Error("503")).mockRejectedValueOnce(new Error("503"))
      .mockResolvedValueOnce({ text: JSON.stringify({ items: [] }), inputTokens: 3, outputTokens: 1 });
    expect(await runStruct(client, { callGemini })).toEqual({ items: [] });
    expect(callGemini).toHaveBeenCalledTimes(3);
    expect(calls.map((c) => c.status)).toEqual(["ok"]);
  });

  it.each([
    ["all attempts fail", async () => { throw new Error("boom"); }, "boom",
      { status: "error", error: "boom", input_tokens: 0, output_tokens: 0, cost_estimate: 0 }],
    ["schema rejects output", okResult({ items: [{ name: 1 }] }), /schema/i, { status: "schema_invalid" }],
    ["truncated mid-JSON reply", async () => ({ text: '{"items":[{"name":"Egg", "gra', inputTokens: 10, outputTokens: 1200 }),
      /not valid JSON/i, { status: "schema_invalid" }],
    ["AbortError writes timeout", async () => { throw Object.assign(new Error("aborted"), { name: "AbortError" }); },
      "aborted", { status: "timeout" }],
    ["ProviderHttpError writes provider_error", async () => { throw new ProviderHttpError(503, "gemini 503"); },
      "gemini 503", { status: "provider_error" }],
  ])("records failure row when %s", async (_name, callGemini, errMatch, expected) => {
    const { client, calls } = fakeAdmin();
    await expect(runStruct(client, { callGemini })).rejects.toThrow(errMatch);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject(expected);
  });

  it("charges billed rejected attempts and carries them into a later ok row", async () => {
    const a = fakeAdmin();
    await expect(runStruct(a.client, { callGemini: okResult({ items: [{ name: 1 }] }, 500, 800) })).rejects.toThrow(/schema/i);
    expect(a.calls).toHaveLength(1);
    expect(a.calls[0]).toMatchObject({ status: "schema_invalid", input_tokens: 1500, output_tokens: 2400 });
    expect(a.calls[0].cost_estimate).toBeCloseTo(3 * estimateCostUsd(a.calls[0].model_id as string, 500, 800), 10);
    const b = fakeAdmin();
    let n = 0;
    const callGemini = async () => n++ === 0
      ? { text: JSON.stringify({ items: [{ name: 1 }] }), inputTokens: 100, outputTokens: 10 }
      : { text: JSON.stringify({ items: [{ name: "egg", grams: 50 }] }), inputTokens: 100, outputTokens: 20 };
    await runStruct(b.client, { callGemini });
    expect(b.calls).toHaveLength(1);
    expect(b.calls[0]).toMatchObject({ status: "ok", input_tokens: 200, output_tokens: 30 });
  });

  it("opens the circuit after five failures in ten minutes", async () => {
    const { client } = fakeAdmin();
    const boom = { callGemini: async (): Promise<never> => { throw new Error("x"); } };
    for (let i = 0; i < 5; i++) await expect(runStruct(client, boom)).rejects.toThrow("x");
    await expect(runStruct(client, boom))
      .rejects.toThrow("circuit open for google gemini-3.8-flash: 5 failures in the last 10 minutes");
  });

  it.each([
    ["custom env cap", "0.50", [0.4, 0.12], false],
    ["default $2 cap", undefined, [2.0], true],
  ])("refuses before calling provider at %s", async (_label, cap, spend, checkHttp) => {
    if (cap) vi.stubEnv("AI_DAILY_SPEND_CAP_USD", cap);
    const { client, calls } = fakeAdmin({ spend });
    const callGemini = vi.fn();
    const err = await runStruct(client, { callGemini }).catch((e: unknown) => e);
    if (checkHttp) expect(err).toBeInstanceOf(HttpError);
    expect(err).toMatchObject({ status: 429, code: "spend_cap" });
    expect(callGemini).not.toHaveBeenCalled();
    expect(calls).toHaveLength(0);
  });

  it("marks weekly review as background and enforces concurrent spend reservations", async () => {
    const seen: boolean[] = [];
    for (const payload of [P("textToItems", [{ text: "two eggs" }]), weeklyReviewPayload("week")]) {
      const probe = fakeAdmin().client;
      const rpc = mockRpcSpy(probe);
      await runStruct(probe, { callGemini: okResult({ items: [] }, 10, 10) }, { payload }).catch(() => undefined);
      seen.push((rpc.mock.calls.find(([fn]) => fn === "ai_spend_reserve_split")?.[1] as { p_background: boolean }).p_background);
    }
    expect(seen).toEqual([false, true]);
    vi.stubEnv("AI_DAILY_SPEND_CAP_USD", "2");
    const one = (admin: unknown) => runStruct(admin, { callGemini: okResult({ items: [] }, 100_000, 50_000) },
      { payload: P("textToItems", [{ text: "two eggs" }]) });
    const probe = fakeAdmin().client;
    const rpc = mockRpcSpy(probe);
    await one(probe);
    const hold = Number((rpc.mock.calls.find(([fn]) => fn === "ai_spend_reserve_split")?.[1] ?? {}).p_amount_usd);
    expect(hold).toBeGreaterThan(0);
    const { client, calls } = fakeAdmin({ spend: [2 - 1.5 * hold] });
    const res = await Promise.allSettled([one(client), one(client)]);
    const rej = res.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(res.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(rej).toHaveLength(1);
    expect(rej[0].reason).toMatchObject({ status: 429, code: "spend_cap" });
    expect(calls.map((c) => c.status)).toEqual(["ok"]);
  });

  it("computes cost_estimate, honors route override, and logs insert failures without throwing", async () => {
    const a = fakeAdmin();
    await runStruct(a.client, { callGemini: okResult({ items: [] }, 100_000, 50_000) },
      { payload: P("textToItems", [{ text: "two eggs" }]) });
    expect(a.calls[0].cost_estimate).toBeCloseTo(100_000 / 1e6 * 0.75 + 50_000 / 1e6 * 3.75, 6);
    const b = fakeAdmin();
    const callGemini = vi.fn(okResult({ items: [] }, 30, 15));
    await runStruct(b.client, { callGemini }, {
      payload: P("coach", [{ text: "how did the week go?" }]),
      route: { provider: "google", modelId: "gemini-3.8-flash" },
    });
    expect(callGemini).toHaveBeenCalled();
    expect(b.calls[0]).toMatchObject({ provider: "google", model_id: "gemini-3.8-flash", input_tokens: 30, output_tokens: 15 });
    const { client: base } = fakeAdmin();
    const failing = withSpendRpc({ from: (t: string) => ({ ...(base.from(t) as object),
      insert: async () => ({ error: { message: "db unreachable" } }) }) });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const out = await runStruct(failing, { callGemini: okResult({ items: [{ name: "Egg", grams: 100 }] }) },
      { payload: P("textToItems", [{ text: "two eggs" }]) });
    expect(out).toEqual({ items: [{ name: "Egg", grams: 100 }] });
    expect(errorSpy).toHaveBeenCalledWith("ai_calls insert failed",
      expect.objectContaining({ user_id: "u1", error: { message: "db unreachable" } }));
    errorSpy.mockRestore();
  });
});

describe("media, deadlines, grounded calls & SDK pin", () => {
  beforeEach(() => { vi.unstubAllEnvs(); });

  it("inlines <4 MB media, uploads & deletes >=4 MB media even on error, and hashes bytes", async () => {
    const up1 = vi.fn();
    let seen: unknown[] = [];
    await runStruct(fakeAdmin().client, { uploadMedia: up1,
      callGemini: async (_m: string, parts: unknown[]) => {
        seen = parts; return { text: JSON.stringify({ items: [] }), inputTokens: 1, outputTokens: 1 };
      } }, { payload: P("photoToItems", [{ text: "plate" }], { bytes: new Uint8Array(16), mimeType: "image/jpeg" }) });
    expect(up1).not.toHaveBeenCalled();
    expect(seen.at(-1)).toEqual({ inlineData: { mimeType: "image/jpeg", data: expect.any(String) } });
    const up2 = vi.fn().mockResolvedValue({ uri: "files/abc", name: "files/abc" });
    const del = vi.fn().mockResolvedValue(undefined);
    await expect(runStruct(fakeAdmin().client, { uploadMedia: up2, deleteMedia: del,
      callGemini: async () => { throw new Error("boom"); } },
    { payload: P("photoToItems", [], { bytes: new Uint8Array(4 * 1024 * 1024), mimeType: "image/jpeg" }) }))
      .rejects.toThrow("boom");
    expect(up2).toHaveBeenCalledTimes(1);
    expect(del).toHaveBeenCalledWith("files/abc");
    const media = { bytes: new Uint8Array([1, 2, 3]), mimeType: "image/jpeg" };
    expect(inputHashFor([{ text: "a" }], media)).toBe(inputHashFor([{ text: "a" }], media));
    expect(inputHashFor([{ text: "a" }], media)).not.toBe(inputHashFor([{ text: "a" }]));
  });

  it("enforces call deadline and cuts stalled attempts short for retries", async () => {
    const a = fakeAdmin();
    let t = Date.now();
    await expect(runStruct(a.client, { callGemini: hang },
      { payload: P("textToItems", [{ text: "x" }]), timeoutMs: 150 })).rejects.toThrow();
    expect(Date.now() - t).toBeLessThan(400);
    expect(a.calls).toHaveLength(1);
    expect(a.calls[0].status).toBe("timeout");
    let n = 0;
    const flaky = async () => ++n < 3 ? Promise.reject(new Error("boom"))
      : { text: JSON.stringify({ items: [] }), inputTokens: 1, outputTokens: 1 };
    expect(await runStruct(fakeAdmin().client, { callGemini: flaky },
      { payload: P("textToItems", [{ text: "x" }]), timeoutMs: 5_000 })).toEqual({ items: [] });
    expect(n).toBe(3);
    let s = 0;
    const stallOnce = async () => ++s === 1 ? hang()
      : { text: JSON.stringify({ items: [] }), inputTokens: 1, outputTokens: 1 };
    expect(await runStruct(fakeAdmin().client, { callGemini: stallOnce as never },
      { payload: P("textToItems", [{ text: "x" }]), timeoutMs: 5_000, attemptTimeoutMs: 120 })).toEqual({ items: [] });
    expect(s).toBe(2);
    t = Date.now();
    await expect(runStruct(fakeAdmin().client, { callGemini: hang },
      { payload: P("textToItems", [{ text: "x" }]), timeoutMs: 300, attemptTimeoutMs: 120 })).rejects.toThrow();
    expect(Date.now() - t).toBeLessThan(600);
  });

  it.each([
    [["wheat thins allergens"], 12, 30, 1, 0.014],
    [[], 10, 20, 0, 0],
  ])("prices generateGrounded with queries=%j", async (queries, inT, outT, count, surcharge) => {
    const { client, calls } = fakeAdmin();
    const out = await generateGrounded(gArgs(client), { callGeminiGrounded: gOk("A wheat cracker.", queries, inT, outT) });
    expect(out).toMatchObject({ text: "A wheat cracker.", webSearchQueries: count });
    expect(calls[0]).toMatchObject({ user_id: "u1", purpose: "lookup", provider: "google",
      model_id: GEMINI_FLASH, status: "ok", input_tokens: inT, output_tokens: outT });
    expect(calls[0].cost_estimate).toBeCloseTo(estimateCostUsd(GEMINI_FLASH, inT, outT) + surcharge, 10);
  });

  it("handles generateGrounded timeout, turn abort, pre-abort, and spend cap", async () => {
    const tOut = fakeAdmin();
    let t = Date.now();
    await expect(generateGrounded(gArgs(tOut.client, { timeoutMs: 120 }), { callGeminiGrounded: hang })).rejects.toThrow();
    expect(Date.now() - t).toBeLessThan(400);
    expect(tOut.calls[0]).toMatchObject({ status: "timeout", cost_estimate: 0 });
    const ab = fakeAdmin();
    const turn = new AbortController();
    let sig: AbortSignal | undefined;
    setTimeout(() => turn.abort(), 30);
    t = Date.now();
    await expect(generateGrounded(gArgs(ab.client, { signal: turn.signal }),
      { callGeminiGrounded: (_m, _p, s) => { sig = s; return hang(); } })).rejects.toThrow();
    expect(Date.now() - t).toBeLessThan(400);
    expect(sig?.aborted).toBe(true);
    expect(ab.calls[0]).toMatchObject({ status: "timeout", cost_estimate: 0 });
    const pre = new AbortController(); pre.abort();
    const preAdmin = fakeAdmin(); const fn1 = vi.fn();
    await expect(generateGrounded(gArgs(preAdmin.client, { signal: pre.signal }), { callGeminiGrounded: fn1 })).rejects.toThrow();
    expect(fn1).not.toHaveBeenCalled(); expect(preAdmin.calls).toHaveLength(0);
    vi.stubEnv("AI_DAILY_SPEND_CAP_USD", "0.50");
    const cap = fakeAdmin({ spend: [0.4, 0.12] }); const fn2 = vi.fn();
    await expect(generateGrounded(gArgs(cap.client), { callGeminiGrounded: fn2 }))
      .rejects.toMatchObject({ status: 429, code: "spend_cap" });
    expect(fn2).not.toHaveBeenCalled(); expect(cap.calls).toHaveLength(0);
  });

  it("refuses before calling provider when installed SDK major drifts", async () => {
    vi.resetModules();
    vi.doMock("@/lib/ai/sdk-version.json", () => ({ default: { version: "3.0.0", major: 3 } }));
    const { generateStructured: fresh } = await import("./adapter");
    const { capturePayload } = await import("./gemini-payloads");
    const { client, calls } = fakeAdmin();
    const callGemini = vi.fn(okResult({ items: [] }, 1, 1));
    await expect(fresh({ payload: capturePayload("textToItems", { text: "eggs", localDate: "2026-09-23" }),
      userId: "u1", schema, admin: client as never }, { sleep: noSleep, callGemini }))
      .rejects.toThrow("@google/genai major 3 is installed; Phase 0 pins major 2");
    expect(callGemini).not.toHaveBeenCalled();
    expect(calls).toHaveLength(0);
    vi.doUnmock("@/lib/ai/sdk-version.json");
  });
});
