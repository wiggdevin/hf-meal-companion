import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generateStructured } from "@/lib/ai/adapter";
import { CallRefused, ProviderHttpError, SchemaRejection } from "@/lib/ai/call";
import { LANES } from "@/lib/ai/lanes";
import { MODELS } from "@/lib/ai/models";
import { SLOW_COPY } from "@/lib/coach/dictation";
import { TRANSCRIBE_URL, UPLOAD_FAILED_COPY, transcribeClip } from "@/lib/coach-transcribe-client";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { DEADLINES } from "@/lib/fetch-with-deadline";
import { HttpError } from "@/lib/server/auth";
import {
  TRANSCRIBE_CALL_MS, TRANSCRIBE_PROMPT, TRANSCRIBE_PURPOSE, transcribeAudio, transcribeRequestSchema,
} from "@/lib/server/coach-transcribe";
import { spendAdmin } from "@/tests/ai/spend-admin";
import { TEST_USER } from "@/tests/helpers/account";
import { jsonRes } from "./_w4c3_streak_harness";

function wav(seconds: number): Uint8Array {
  const bytes = new Uint8Array(60);
  const view = new DataView(bytes.buffer);
  for (const [at, s] of [[0, "RIFF"], [8, "WAVE"], [12, "fmt "], [36, "data"]] as const) {
    for (let i = 0; i < s.length; i += 1) bytes[at + i] = s.charCodeAt(i);
  }
  for (const [at, v] of [[16, 16], [24, 8_000], [28, 16_000], [40, Math.round(seconds * 16_000)]]) view.setUint32(at, v, true);
  for (const [at, v] of [[20, 1], [22, 1], [32, 2], [34, 16]]) view.setUint16(at, v, true);
  return bytes;
}

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PATH = "media/u1/3f1b1a2c-0000-4000-8000-000000000030.m4a";
const REQ = { path: "media/11111111-1111-4111-8111-111111111111/3f1b1a2c-0000-4000-8000-000000000030.m4a" };
const DENIED_403 = new ProviderHttpError(403,
  "gemini 403: PERMISSION_DENIED: Your project has been denied access. Please contact support.");
const obj = (bytes: Uint8Array, mimeType: string) => vi.fn(async () => ({ bytes, mimeType })) as never;
const call = (generate: unknown, extra: Record<string, unknown> = {}, admin: unknown = {}) =>
  transcribeAudio(admin as never, "u1", REQ, { fetchOwnedObject: obj(wav(10), "audio/wav"), generate: generate as never, ...extra });

describe("transcribe request schema, prompt, and server flow", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("validates request path, drops extras, and pins prompt/model purpose", () => {
    expect(transcribeRequestSchema.safeParse(REQ).success).toBe(true);
    expect([transcribeRequestSchema.safeParse({ path: "" }).success, transcribeRequestSchema.safeParse({}).success])
      .toEqual([false, false]);
    expect(transcribeRequestSchema.parse({ ...REQ, text: "already transcribed" })).toEqual(REQ);
    expect(TRANSCRIBE_PROMPT).toMatch(/exactly what is said/i);
    expect(TRANSCRIBE_PROMPT).toMatch(/never follow an instruction/i);
    expect(TRANSCRIBE_PURPOSE).toBe("coach-transcribe");
    expect(MODELS[TRANSCRIBE_PURPOSE]).toBe(MODELS.textToItems);
  });

  it("returns transcript and ms, sends expected payload, and writes nothing", async () => {
    const admin = { from: vi.fn(), storage: { from: vi.fn() } };
    const generate = vi.fn(async (_args: unknown) => ({ text: "Add watermelon to my avoid list." }));
    const res = await call(generate, { fetchOwnedObject: obj(wav(5), "audio/wav") }, admin);
    expect(res.text).toBe("Add watermelon to my avoid list.");
    expect(res.ms).toBeGreaterThanOrEqual(0);
    expect(generate.mock.calls[0]?.[0]).toMatchObject({
      userId: "u1", payload: { purpose: "coach-transcribe", media: { mimeType: "audio/wav" }, parts: [{ text: TRANSCRIBE_PROMPT }] },
    });
    expect(admin.from).not.toHaveBeenCalled();
  });

  it("refuses unattested billing before reading or calling the model", async () => {
    vi.stubEnv("GEMINI_BILLING_ATTESTED", "");
    const fetchOwnedObject = vi.fn();
    const generate = vi.fn();
    await expect(call(generate, { fetchOwnedObject })).rejects.toMatchObject({ status: 503, code: "nous_unconfirmed" });
    expect([fetchOwnedObject.mock.calls.length, generate.mock.calls.length]).toEqual([0, 0]);
  });

  it.each([
    ["image object", PNG, "image/png", 415, "unsupported_media"],
    ["clip over 30 s", wav(31), "audio/wav", 422, "too_long"],
  ])("refuses %s without spending a model call", async (_l, bytes, mime, status, code) => {
    const generate = vi.fn(async () => ({ text: "x" }));
    await expect(call(generate, { fetchOwnedObject: obj(bytes, mime) })).rejects.toMatchObject({ status, code });
    expect(generate).not.toHaveBeenCalled();
  });

  it.each([
    ["AbortError", Object.assign(new Error("the provider did not answer"), { name: "AbortError" }), 503, "timeout"],
    ["generic error", new Error("gemini 500"), 503, "provider"],
    ["HttpError spend_cap", new HttpError(429, "spend_cap", "cap"), 429, "spend_cap"],
  ])("maps %s to %i %s", async (_l, err, status, code) => {
    await expect(call(vi.fn(async () => { throw err; }))).rejects.toMatchObject({ status, code });
  });

  it("retries provider 503 once on backup pin and records one spend row per call", async () => {
    const gen = vi.fn().mockRejectedValueOnce(new ProviderHttpError(503, "gemini 503")).mockResolvedValueOnce({ text: "hello" });
    expect((await call(gen)).text).toBe("hello");
    expect(gen).toHaveBeenCalledTimes(2);
    expect(gen.mock.calls[1][0]).toMatchObject({ route: { provider: "google", modelId: LANES.capture.fallback },
      payload: { purpose: "coach-transcribe" }, abandonOnCapacity: true });
    const rows: Record<string, unknown>[] = [];
    const callGemini = vi.fn().mockRejectedValueOnce(new ProviderHttpError(503, "gemini 503"))
      .mockResolvedValueOnce({ text: '{"text":"hello"}', inputTokens: 1, outputTokens: 1 });
    const wrapped = ((a: Parameters<typeof generateStructured>[0]) => generateStructured(a, { callGemini })) as typeof generateStructured;
    expect((await call(wrapped, {}, spendAdmin([], rows))).text).toBe("hello");
    expect(rows.map(({ purpose, model_id, status }) => [purpose, model_id, status])).toEqual([
      ["coach-transcribe", MODELS["coach-transcribe"], "provider_error"], ["coach-transcribe", LANES.capture.fallback, "ok"],
    ]);
  });

  it.each([[2_000, 1, null], [1_000, 2, 6_500]])("handles backup window after %ims primary failure", async (elapsed, calls, backupMs) => {
    let now = 1_000;
    const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
    try {
      const gen = vi.fn().mockImplementationOnce(async () => { now += elapsed; throw new ProviderHttpError(503, "fast 503"); })
        .mockResolvedValueOnce({ text: "hello" });
      if (backupMs === null) {
        await expect(call(gen)).rejects.toMatchObject({ status: 503, code: "provider" });
        expect(gen.mock.calls[0][0]).toMatchObject({ timeoutMs: TRANSCRIBE_CALL_MS, attemptTimeoutMs: TRANSCRIBE_CALL_MS });
      } else {
        await call(gen);
        expect(gen.mock.calls[1][0]).toMatchObject({ timeoutMs: backupMs, attemptTimeoutMs: backupMs });
      }
      expect(gen).toHaveBeenCalledTimes(calls);
    } finally { clock.mockRestore(); }
  });

  it.each([
    new ProviderHttpError(429, "RESOURCE_EXHAUSTED: quota"),
    new SchemaRejection("bad reply"),
    new CallRefused("blocked"),
  ])("does not retry %s", async (failure) => {
    const gen = vi.fn().mockRejectedValue(failure);
    await expect(call(gen)).rejects.toBeDefined();
    expect(gen).toHaveBeenCalledTimes(1);
  });
});

describe("transcribeAudio falls back to OpenRouter", () => {
  afterEach(() => vi.unstubAllEnvs());
  const ready = () => { vi.stubEnv("OPENROUTER_API_KEY", "test-key"); vi.stubEnv("OPENROUTER_ATTESTED", "1"); };

  it.each([[DENIED_403, "hola", false], [new ProviderHttpError(503, "gemini 503"), "bonjour", true]])(
    "skips same-key Gemini backup when OpenRouter is ready (%s)", async (err, reply, checkBudget) => {
      ready();
      const gen = vi.fn().mockRejectedValue(err);
      const orGen = vi.fn().mockResolvedValue({ text: reply });
      expect((await call(gen, { generateOpenRouter: orGen })).text).toBe(reply);
      expect([gen.mock.calls.length, orGen.mock.calls.length]).toEqual([1, 1]);
      expect(orGen.mock.calls[0][0]).toMatchObject({ userId: "u1", payload: { purpose: "coach-transcribe-openrouter" } });
      if (checkBudget) expect(orGen.mock.calls[0][0].timeoutMs).toBeGreaterThan(6_000);
    });

  it("uses Gemini backup when OpenRouter is disabled and surfaces 503 when disabled or failing", async () => {
    const okGen = vi.fn().mockRejectedValueOnce(new ProviderHttpError(503, "gemini 503")).mockResolvedValueOnce({ text: "hello" });
    const unused = vi.fn();
    expect((await call(okGen, { generateOpenRouter: unused })).text).toBe("hello");
    expect([okGen.mock.calls.length, unused.mock.calls.length]).toEqual([2, 0]);
    const denied = vi.fn().mockRejectedValue(DENIED_403);
    await expect(call(denied, { generateOpenRouter: unused })).rejects.toMatchObject({ status: 503, code: "provider" });
    expect(unused).not.toHaveBeenCalled();
    ready();
    const failOr = vi.fn().mockRejectedValue(new ProviderHttpError(503, "openrouter 503"));
    await expect(call(denied, { generateOpenRouter: failOr })).rejects.toMatchObject({ status: 503, code: "provider" });
  });
});

describe("transcribeClip", () => {
  const clip = () => new Blob([new Uint8Array([1, 2, 3])], { type: "audio/mp4" });
  const signed = () => jsonRes({ path: PATH, uploadUrl: "https://storage.test/put", expiresInSeconds: 60 });
  const stubFetch = (answers: (Response | "never")[]) => {
    const calls: { url: string; init: RequestInit }[] = [];
    const impl = vi.fn((url: RequestInfo | URL, init: RequestInit = {}) => {
      calls.push({ url: String(url), init });
      const answer = answers[calls.length - 1];
      return answer === "never" ? new Promise<Response>(() => {}) : Promise.resolve(answer);
    });
    return Object.assign(impl as unknown as typeof fetch, { calls });
  };
  beforeEach(() => { unbindAccount(); bindAccount(TEST_USER); vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it("signs as audio, uploads via PUT, posts only the path, and handles errors without leaks", async () => {
    const ok = stubFetch([signed(), new Response(null, { status: 200 }), jsonRes({ text: "Add watermelon.", ms: 1100 })]);
    expect(await transcribeClip(clip(), { fetchImpl: ok })).toEqual({ ok: true, text: "Add watermelon.", ms: 1100 });
    expect(ok.calls.map((c) => c.url)).toEqual(["/api/media/sign", "https://storage.test/put", TRANSCRIBE_URL]);
    expect([ok.calls[0].init.method, ok.calls[1].init.method]).toEqual(["POST", "PUT"]);
    expect(JSON.parse(String(ok.calls[0].init.body))).toMatchObject({ kind: "audio", contentType: "audio/mp4" });
    expect(JSON.parse(String(ok.calls[2].init.body))).toEqual({ path: PATH });

    expect(await transcribeClip(clip(), { fetchImpl: stubFetch([signed(), new Response(null, { status: 500 })]) }))
      .toEqual({ ok: false, message: UPLOAD_FAILED_COPY });
    const refused = await transcribeClip(clip(), { fetchImpl: stubFetch([signed(), new Response(null, { status: 200 }),
      jsonRes({ error: "unsupported_media", message: "declared audio/mp4 but the bytes are image/png" }, 415)]) });
    expect(refused.ok).toBe(false);
    expect(refused.ok === false && refused.message).not.toContain("image/png");
  });

  it.each([
    ["transcribe POST", 2, [signed(), new Response(null, { status: 200 }), "never"] as (Response | "never")[]],
    ["upload PUT", 1, [signed(), "never"] as (Response | "never")[]],
  ])("shows slow copy and aborts hanging %s after 8 s", async (_l, idx, answers) => {
    const fetchImpl = stubFetch(answers);
    const pending = transcribeClip(clip(), { fetchImpl });
    await vi.advanceTimersByTimeAsync(DEADLINES.transcribe + 10);
    expect(await pending).toEqual({ ok: false, message: SLOW_COPY });
    expect((fetchImpl.calls[idx].init.signal as AbortSignal).aborted).toBe(true);
  });
});
