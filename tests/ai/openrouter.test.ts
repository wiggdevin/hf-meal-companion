/** OpenRouter transport, attestation, loose JSON decoding, audio/document parts, and Plan fallback ledger. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { generateStructured } from "@/lib/ai/adapter";
import { AttestationRefused } from "@/lib/ai/attestation";
import { CallRefused, ProviderHttpError, SchemaRejection } from "@/lib/ai/call";
import { documentReadSchema } from "@/lib/ai/document";
import { isCapacityFailure } from "@/lib/ai/failures";
import { toPlainJsonSchema } from "@/lib/ai/json-schema";
import { LANES } from "@/lib/ai/lanes";
import { generateOpenRouter, parseLooseObject } from "@/lib/ai/openrouter";
import * as orP from "@/lib/ai/openrouter-payloads";
import { providerFallbackWorthTrying } from "@/lib/ai/provider-fallback";
import { CAPTURE_SCHEMAS } from "@/lib/ai/schemas";
import { APP_NAME } from "@/lib/brand";
import { HttpError } from "@/lib/server/auth";
import { readDocument } from "@/lib/server/plan-document";
import { inspire } from "@/lib/server/plan-inspire";
import { syntheticJpeg } from "../helpers/synthetic-images";
import { abortErr, jsonRes, orBody, type Row } from "./_helpers";
import { spendAdmin } from "./spend-admin";

const KEY = "sk-or-v1-test-secret-do-not-leak", MODEL = "openai/gpt-5-mini", JPEG = syntheticJpeg();
const SCHEMA = z.object({ kind: z.literal("final"), text: z.string() });
const PDF = new TextEncoder().encode("%PDF-1.4 plan"), JPEG_STUB = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
const DOC_REPLY = { kind: "other", title: null, days: [], ingredients: [], menu: [] };
const ING_REPLY = { kind: "ingredients", title: null, ingredients: ["eggs"], plate: null, menu: [] };
const DOC_REQ = { kind: "text" as const, text: "Lunch: eggs", localDate: "2026-10-05", slot: "meal-2" as const, slotTime: "12:30", targetKcal: 600 };
const PHOTO_REQ = { kind: "photo" as const, localDate: "2026-10-05", mediaPath: "media/u/photo.jpg" };
const attest = () => { vi.stubEnv("OPENROUTER_ATTESTED", "1"); vi.stubEnv("OPENROUTER_API_KEY", KEY); };
const okOr = (x: unknown, u?: Record<string, number>) => jsonRes(orBody(x, u));
const badRes = (status: number, body = "rate limited") => new Response(body, { status });
const bodyAt = (i = 0) => JSON.parse(String((fm().mock.calls[i] as [string, RequestInit])[1].body));
const fm = () => vi.mocked(fetch);
const orCall = (payload: Parameters<typeof generateOpenRouter>[0]["payload"], schema: z.ZodTypeAny, modelId = "google/gemini-2.5-flash") =>
  generateOpenRouter({ payload, userId: "u1", admin: spendAdmin([], []) as never, modelId, schema });

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
describe("OpenRouter transport", () => {
  let inserted: Row[], admin: ReturnType<typeof spendAdmin>;
  const run = (over: Record<string, unknown> = {}, deps?: Parameters<typeof generateOpenRouter>[1]) => generateOpenRouter({
    payload: orP.coachOpenRouterPayload(["USER: hi"]), userId: "u1", admin: admin as never, modelId: MODEL, schema: SCHEMA, ...over,
  }, deps);
  beforeEach(() => { inserted = []; admin = spendAdmin([], inserted); vi.stubGlobal("fetch", vi.fn()); });

  it("keeps hard limits for other Coach models and other Gemini purposes", async () => {
    attest();
    const limited = z.object({ text: z.string().max(16), items: z.array(z.string()).max(2) });
    fm().mockImplementation(async () => okOr({ text: "ok", items: [] }));
    const schemas = { schema: limited, providerSchema: limited };
    await run(schemas);
    await run({ ...schemas, modelId: "google/gemini-2.5-flash", payload: orP.documentPlanPayload({ kind: "image", bytes: JPEG }) });
    for (const i of [0, 1]) expect(bodyAt(i).response_format.json_schema.schema).toEqual(toPlainJsonSchema(limited));
  });

  it("builds an OpenAI-compatible request with ZDR, attribution headers, schema, and max_tokens", async () => {
    attest();
    fm().mockResolvedValue(okOr({ kind: "final", text: "hi" }));
    const payload = orP.coachOpenRouterPayload(["USER: what should I eat"]);
    await expect(run({ payload, maxOutputTokens: 3072 })).resolves.toEqual({ kind: "final", text: "hi" });
    const [url, init] = fm().mock.calls[0] as [string, RequestInit], h = init.headers as Record<string, string>;
    expect([fm().mock.calls.length, url]).toEqual([1, "https://openrouter.ai/api/v1/chat/completions"]);
    expect(h).toMatchObject({ authorization: `Bearer ${KEY}`, "content-type": "application/json", "x-title": APP_NAME });
    expect(h["http-referer"]).toMatch(/^https?:\/\//);
    expect(bodyAt(0)).toMatchObject({ model: MODEL, messages: [{ role: "user", content: payload.text }], usage: { include: true },
      provider: { data_collection: "deny", zdr: true, require_parameters: true }, max_tokens: 3072,
      response_format: { type: "json_schema", json_schema: { schema: toPlainJsonSchema(SCHEMA) } } });
  });
  it("encodes free-form args as JSON strings (no empty sub-schema) and decodes them back", async () => {
    attest();
    fm().mockResolvedValueOnce(okOr({ kind: "final", text: "hi", args: {} })).mockResolvedValueOnce(okOr({ kind: "tool",
      calls: [{ name: "suggest_options", args: '{"kind":"snack","count":2}' }, { name: "get_day", args: "" }] }));
    await run({ schema: z.object({ kind: z.literal("final"), text: z.string(), args: z.unknown() }) });
    const empties: string[] = [];
    const walk = (n: unknown, p: string) => {
      if (!n || typeof n !== "object") return;
      if (!Array.isArray(n) && Object.keys(n).length === 0) empties.push(p);
      for (const [k, v] of Object.entries(n)) walk(v, `${p}.${k}`);
    };
    const s0 = bodyAt(0).response_format.json_schema.schema;
    walk(s0, "$");
    expect([empties, s0.properties.args.type]).toEqual([[], "string"]);
    const toolSchema = z.object({ kind: z.literal("tool"), calls: z.array(z.object({ name: z.string(), args: z.unknown() })) });
    const out = await run({ payload: orP.coachOpenRouterPayload(["USER: snacks"]), schema: toolSchema }) as unknown as {
      calls: unknown[] };
    expect(out.calls).toEqual([{ name: "suggest_options", args: { kind: "snack", count: 2 } }, { name: "get_day", args: {} }]);
    expect(bodyAt(1).response_format.json_schema.schema.properties.calls.items.properties.args.type).toBe("string");
  });
  it("records provider tokens/cost and defaults cost to 0 when usage.cost is absent", async () => {
    attest();
    fm().mockResolvedValueOnce(okOr({ kind: "final", text: "ok" }, { prompt_tokens: 123, completion_tokens: 45, cost: 0.00987 }))
      .mockResolvedValueOnce(okOr({ kind: "final", text: "ok" }));
    await run();
    await run();
    expect(inserted[0]).toMatchObject({ provider: "openrouter", model_id: MODEL, input_tokens: 123, output_tokens: 45, status: "ok" });
    expect(inserted[0].cost_estimate).toBeCloseTo(0.00987, 6);
    expect(inserted[1].cost_estimate).toBe(0);
  });
  it.each([429, 503])("maps %s to a capacity failure (retried once unless abandonOnCapacity)", async (status) => {
    attest();
    fm().mockResolvedValue(badRes(status));
    const err = await run({}, { sleep: async () => {} }).catch((e: unknown) => e) as ProviderHttpError;
    expect([err instanceof ProviderHttpError, err.status, isCapacityFailure(err), fm().mock.calls.length, inserted[0].status])
      .toEqual([true, status, true, 2, "provider_error"]);
    fm().mockClear().mockResolvedValue(badRes(status));
    await expect(run({ abandonOnCapacity: true }, { sleep: async () => {} })).rejects.toBeInstanceOf(ProviderHttpError);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("does not retry 400, redacts error bodies/keys, and refuses missing key without fetch", async () => {
    attest();
    fm().mockResolvedValueOnce(badRes(400, "bad schema"));
    await expect(run()).rejects.toBeInstanceOf(ProviderHttpError);
    expect(fetch).toHaveBeenCalledTimes(1);
    fm().mockResolvedValueOnce(badRes(400, "invalid request: SECRET_PROMPT I have colitis and take humira"));
    const e1 = await run().catch((e: unknown) => e) as ProviderHttpError;
    expect([e1 instanceof ProviderHttpError, e1.status, e1.message.includes("SECRET_PROMPT"),
      JSON.stringify(inserted).includes("SECRET_PROMPT")]).toEqual([true, 400, false, false]);
    fm().mockResolvedValueOnce(badRes(500, "rate limited, slow down"));
    const e2 = await run().catch((e: unknown) => e) as Error;
    expect([e2 instanceof Error, e2.message.includes(KEY), JSON.stringify(inserted).includes(KEY)]).toEqual([true, false, false]);
    const fresh: Row[] = [];
    admin = spendAdmin([], fresh);
    fm().mockClear();
    vi.stubEnv("OPENROUTER_API_KEY", "");
    await expect(run()).rejects.toThrow(/OPENROUTER_API_KEY/);
    expect([fm().mock.calls.length, fresh]).toEqual([0, []]);
  });
});
describe("a streamed OpenRouter reply that is cut off", () => {
  const REPLY = JSON.stringify({ kind: "final", text: "Have the oats." }), HALF = REPLY.slice(0, 30);
  const chunk = (text: string) => `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`;
  const sse = (body: ReadableStream<Uint8Array> | string) => new Response(body, { headers: { "content-type": "text/event-stream" } });
  const whole = () => sse(`${chunk(REPLY)}data: [DONE]\n\n`), cut = () => sse(chunk(HALF));
  /** Sends some text and then loses the socket, as Node reports it. */
  const dropped = () => {
    let sent = false;
    return sse(new ReadableStream<Uint8Array>({ pull(c) {
      if (sent) { c.error(new TypeError("terminated")); return; }
      sent = true; c.enqueue(new TextEncoder().encode(chunk(HALF)));
    } }));
  };
  const unreachable = (): Response => { throw new TypeError("fetch failed"); };
  async function ask(first: () => Response, over: Record<string, unknown> = {}, second = whole) {
    attest();
    const shown: string[] = [], rows: Row[] = [];
    let calls = 0;
    vi.stubGlobal("fetch", vi.fn(async () => { calls += 1; return calls === 1 ? first() : second(); }));
    const result = await generateOpenRouter({ payload: orP.coachOpenRouterPayload(["USER: hi"]), userId: "u1",
      admin: spendAdmin([], rows) as never, modelId: MODEL, schema: SCHEMA, abandonOnCapacity: true,
      onText: (raw: string) => { shown.push(raw); }, ...over }, { sleep: async () => undefined }).catch((e: Error) => e.message);
    return { result, calls, shown, rows };
  }

  it.each([["ends early", cut], ["loses its socket", dropped], ["answers 502", () => badRes(502)], ["answers 504", () => badRes(504)],
    ["cannot be reached", unreachable]])("asks once more when the first try %s, and clears the half reply first", async (_what, first) => {
    const { result, calls, shown, rows } = await ask(first);
    expect([result, calls, rows.length]).toEqual([{ kind: "final", text: "Have the oats." }, 2, 1]);
    expect(shown.slice(-2)).toEqual(["", REPLY]);
  });
  it("gives up after the second try", async () => {
    expect(await ask(cut, {}, cut)).toMatchObject({ calls: 2, result: "openrouter 502" });
  });
  it.each([400, 429, 500, 503])("does not ask again after a %i", async (status) => {
    expect(await ask(() => badRes(status))).toMatchObject({ calls: 1, result: expect.stringContaining(String(status)) });
  });
  it("does not ask again for a call that is not streamed", async () => {
    expect(await ask(() => badRes(502), { onText: undefined, abandonOnCapacity: false })).toMatchObject({ calls: 1 });
  });
});

describe("OpenRouter attestation, loose JSON, audio & document parts", () => {
  beforeEach(() => { vi.stubGlobal("fetch", vi.fn()); });
  it("gates coach-openrouter behind OPENROUTER_ATTESTED=1 and checks parseLooseObject", () => {
    vi.stubEnv("OPENROUTER_ATTESTED", "");
    vi.stubEnv("OPENROUTER_API_KEY", KEY);
    expect(() => orP.coachOpenRouterPayload(["USER: I have colitis"])).toThrow();
    expect(() => orP.coachOpenRouterPayload(["x"])).toThrow(expect.objectContaining({ status: 503, code: "nous_unconfirmed" }));
    vi.stubEnv("OPENROUTER_ATTESTED", "1");
    expect(orP.coachOpenRouterPayload(["USER: hi"])).toMatchObject({ purpose: "coach-openrouter", text: "USER: hi" });
    expect(['{"kind":"recipe"}', ' {"kind":"recipe"} \n', JSON.stringify('{"kind":"snack"}'), ""].map(parseLooseObject))
      .toEqual([{ kind: "recipe" }, { kind: "recipe" }, { kind: "snack" }, {}]);
    for (const raw of ["kind recipe", 'args: {"kind":"meal","count":2} done', 'Example: {"kind":"snack","count":3}',
      "null", "[]", "true", "1", '"just text"', JSON.stringify("[1,2]"), JSON.stringify(JSON.stringify('{"kind":"snack"}'))]) {
      expect(parseLooseObject(raw)).toBe(raw);
    }
  });
  it("sends audio/mp4 as m4a, audio/wav as wav, PDF as native file, image as image_url", async () => {
    expect(() => orP.documentPlanPayload({ kind: "pdf", bytes: PDF })).toThrow();
    attest();
    expect(() => orP.captureOpenRouterPayload("voiceToItems-openrouter", { slot: "meal-1", localDate: "2026-09-11" },
      { bytes: new Uint8Array([1]), mimeType: "image/png" })).toThrow(/takes/);
    expect(() => orP.documentPlanPayload({ kind: "pdf", bytes: JPEG_STUB })).toThrow(/PDF/);
    expect(() => orP.documentPlanPayload({ kind: "image", bytes: PDF })).toThrow(/JPEG or PNG/);
    expect(() => orP.documentPlanPayload({ kind: "text", text: "   " })).toThrow();
    const mp4 = { bytes: new Uint8Array([1, 2, 3]), mimeType: "audio/mp4" };
    fm().mockImplementationOnce(async () => okOr({ items: [], notes: [] }))
      .mockImplementationOnce(async () => okOr({ text: "hello" })).mockImplementation(async () => okOr(DOC_REPLY));
    const voice = orP.captureOpenRouterPayload("voiceToItems-openrouter", { slot: "meal-1", localDate: "2026-09-11" }, mp4);
    const wav = orP.transcribeOpenRouterPayload({ bytes: new Uint8Array([4, 5, 6]), mimeType: "audio/wav" });
    expect([await orCall(voice, CAPTURE_SCHEMAS.voiceToItems), await orCall(wav, z.object({ text: z.string() }))])
      .toEqual([{ items: [], notes: [] }, { text: "hello" }]);
    expect(bodyAt(0).messages[0].content[1]).toEqual({
      type: "input_audio", input_audio: { format: "m4a", data: Buffer.from(mp4.bytes).toString("base64") } });
    expect(bodyAt(1).messages[0].content[1]).toMatchObject({ type: "input_audio", input_audio: { format: "wav" } });
    for (const p of [orP.documentPlanPayload({ kind: "pdf", bytes: PDF }), orP.documentPlanPayload({ kind: "image", bytes: JPEG_STUB })]) {
      await expect(orCall(p, documentReadSchema, "google/gemini-3-flash-preview")).resolves.toEqual(DOC_REPLY);
    }
    const [pdfBody, imgBody] = [bodyAt(2), bodyAt(3)];
    expect(pdfBody.messages[0].content[1]).toEqual({ type: "file",
      file: { filename: "document.pdf", file_data: `data:application/pdf;base64,${Buffer.from(PDF).toString("base64")}` } });
    expect([pdfBody.plugins, imgBody.messages[0].content[1].type, imgBody.plugins])
      .toEqual([[{ id: "file-parser", pdf: { engine: "native" } }], "image_url", undefined]);
    expect(pdfBody.provider).toMatchObject({ data_collection: "deny", zdr: true });
  });
});
describe("Plan provider fallback ledger", () => {
  it("classifies fallback eligibility and refuses Gemini twin on 403 or unattested Gemini", async () => {
    for (const e of [new ProviderHttpError(429, "quota"), new ProviderHttpError(500, "error"),
      new ProviderHttpError(503, "unavailable"), abortErr("timed out"), new TypeError("fetch failed")]) {
      expect(providerFallbackWorthTrying(e)).toBe(true);
    }
    for (const e of [new SchemaRejection("bad reply"), new CallRefused("blocked"), new AttestationRefused(),
      new HttpError(429, "spend_cap", "cap"), ...[400, 401, 403, 404, 413, 422].map((s) => new ProviderHttpError(s, "safety block")),
      new ProviderHttpError(400, "request timed out")]) expect(providerFallbackWorthTrying(e)).toBe(false);
    vi.stubEnv("OPENROUTER_ATTESTED", "1");
    const generateGemini = vi.fn();
    for (const [err, gem] of [[new ProviderHttpError(403, "safety block"), "1"],
      [new ProviderHttpError(503, "openrouter 503"), ""]] as const) {
      vi.stubEnv("GEMINI_BILLING_ATTESTED", gem);
      await expect(readDocument({} as never, {} as never, "u", DOC_REQ, { generate: vi.fn().mockRejectedValue(err), generateGemini }))
        .rejects.toMatchObject({ status: 503, code: "provider_unavailable" });
    }
    expect(generateGemini).not.toHaveBeenCalled();
  });
  it("records one ledger row per governed call, handles PDF Gemini twin, and falls back on timeout", async () => {
    attest();
    vi.stubEnv("HEALTH_CONTEXT_PROVIDER", "gemini");
    vi.stubEnv("GEMINI_BILLING_ATTESTED", "1");
    const rows: Row[] = [], admin = spendAdmin([], rows) as never;
    const generate = ((a: Parameters<typeof generateOpenRouter>[0]) => generateOpenRouter(a, {
      send: vi.fn(async () => { throw new ProviderHttpError(503, "openrouter 503"); }) as never })) as typeof generateOpenRouter;
    const generateGemini = ((a: Parameters<typeof generateStructured>[0]) => generateStructured(a, {
      callGemini: vi.fn(async () => ({ text: JSON.stringify(a.payload.purpose === "photoToIdeas-gemini" ? ING_REPLY : DOC_REPLY),
        inputTokens: 1, outputTokens: 1 })) as never })) as typeof generateStructured;
    const doc = (admin: unknown, req: Parameters<typeof readDocument>[3], deps: Parameters<typeof readDocument>[4]) =>
      readDocument(admin as never, {} as never, "u", req, deps);
    const ins = (admin: unknown, deps: Parameters<typeof inspire>[4]) => inspire(admin as never, {} as never, "u", PHOTO_REQ, deps);
    const fetchObject = async () => ({ bytes: JPEG, mimeType: "image/jpeg" });
    expect((await ins(admin, { generate, generateGemini, fetchObject })).ingredients).toEqual(["eggs"]);
    expect((await doc(admin, DOC_REQ, { generate, generateGemini })).kind).toBe("other");
    expect(rows.map(({ purpose, provider, model_id, status }) => [purpose, provider, model_id, status])).toEqual([
      ["photoToIdeas", "openrouter", LANES.plan.model, "provider_error"],
      ["photoToIdeas-gemini", "google", LANES.plan.fallback, "ok"],
      ["documentToPlan", "openrouter", LANES.plan.model, "provider_error"],
      ["documentToPlan-gemini", "google", LANES.plan.fallback, "ok"],
    ]);
    const pdfRows: Row[] = [];
    const callGemini = vi.fn<(model: string, parts: unknown[]) => Promise<{ text: string; inputTokens: number; outputTokens: number }>>(
      async () => ({ text: JSON.stringify(DOC_REPLY), inputTokens: 1, outputTokens: 1 }));
    const pdfOut = await doc(spendAdmin([], pdfRows),
      { ...DOC_REQ, kind: "pdf", data: Buffer.from("%PDF-1.4\n1 0 obj << /Type /Page >>").toString("base64") },
      { generate: vi.fn().mockRejectedValue(new ProviderHttpError(503, "openrouter 503")),
        generateGemini: ((a: Parameters<typeof generateStructured>[0]) =>
          generateStructured(a, { callGemini: callGemini as never })) as typeof generateStructured });
    expect([pdfOut.kind, callGemini.mock.calls[0][0]]).toEqual(["other", LANES.plan.fallback]);
    expect(callGemini.mock.calls[0][1]).toEqual(expect.arrayContaining([
      expect.objectContaining({ inlineData: expect.objectContaining({ mimeType: "application/pdf" }) }),
    ]));
    expect(pdfRows.map(({ purpose, model_id, status }) => [purpose, model_id, status]))
      .toEqual([["documentToPlan-gemini", LANES.plan.fallback, "ok"]]);
    const twin = vi.fn().mockResolvedValue(ING_REPLY);
    expect((await ins({}, { generate: vi.fn().mockRejectedValue(abortErr("timed out")), generateGemini: twin, fetchObject })).ingredients)
      .toEqual(["eggs"]);
    expect(twin.mock.calls[0][0].route).toEqual({ provider: "google", modelId: LANES.plan.fallback });
  });
});
