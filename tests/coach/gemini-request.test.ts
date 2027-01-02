/** The coach's outgoing provider requests, read off the wire: the real turn, adapter and SDK over a stubbed `fetch` (#313). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toPlainJsonSchema } from "@/lib/ai/json-schema";
import { turnStepProviderSchema } from "@/lib/coach/wire";
import { withSpendRpc } from "@/tests/ai/spend-admin";
import { makeFakeDb } from "@/tests/coach/_w4c1_db";
import { fallbackReq, fallbackTurnPorts, stubGeminiCoachEnv } from "@/tests/coach/_w4c1_b4_helpers";
import { OPENROUTER_ENV, stubEnv } from "@/tests/coach/_w4c2_db";

type Json = Record<string, unknown>;
type Sent = { url: string; body: Json };
const MAIN = "gemini-3.6-flash", FALLBACK = "gemini-3.8-flash";
const STEP = { kind: "final", text: "Have the chicken.", calls: [], actions: [], suggestions: [], memory: [], reason: "" };
const LIMITS = ["maxItems", "minItems", "maxLength", "minLength", "minimum", "maximum"];

const geminiChunk = (text: string, finishReason = "STOP") => new Response(`data: ${JSON.stringify({
  candidates: [{ content: { role: "model", parts: [{ text }] }, finishReason }],
  usageMetadata: { promptTokenCount: 9, candidatesTokenCount: 9 },
})}\n\n`, { headers: { "content-type": "text/event-stream" } });
const geminiReply = (step: Json = STEP) => geminiChunk(JSON.stringify(step));
const refusal = (code: number, status: string) =>
  new Response(JSON.stringify({ error: { code, status, message: status } }), { status: code });

function stubProviders(answer: (url: string) => Response): Sent[] {
  const sent: Sent[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    sent.push({ url: String(url), body: JSON.parse(String(init?.body)) as Json });
    return answer(String(url));
  }));
  return sent;
}
async function turn() {
  vi.resetModules();
  const { runTurn } = await import("@/tests/coach/fixtures/run-turn");
  const db = withSpendRpc(makeFakeDb().client as never) as never;
  return runTurn(db, db, "u1", fallbackReq("3f1b1a2c-0000-4000-8000-000000000313"), {
    ports: fallbackTurnPorts, classifyIntent: vi.fn().mockResolvedValue(null) as never,
    newId: () => "3f1b1a2c-0000-4000-8000-0000000000c1" });
}
const modelOf = (s: Sent) => /models\/([^:]+):streamGenerateContent/.exec(s.url)?.[1];
const configOf = (s: Sent) => s.body.generationConfig as Json & { responseSchema: Json };
/** Every node with its path, so a limit cannot hide inside a nested list. */
function nodes(node: unknown, path = "$"): [string, Json][] {
  if (!node || typeof node !== "object") return [];
  if (Array.isArray(node)) return node.flatMap((child, i) => nodes(child, `${path}[${i}]`));
  return [[path, node as Json], ...Object.entries(node).flatMap(([k, v]) => nodes(v, `${path}.${k}`))];
}
function expectLightSchema(s: Sent): void {
  expectDescribedLimits(configOf(s).responseSchema);
}
function expectDescribedLimits(schema: Json): void {
  const plain = toPlainJsonSchema(turnStepProviderSchema);
  expect(nodes(schema).filter(([, n]) => LIMITS.some((k) => k in n)).map(([path]) => path)).toEqual([]);
  // The shape is unchanged: the same keys in the same order, all of them required.
  expect(schema.required).toEqual(plain.required);
  expect(Object.keys(schema.properties as Json)).toEqual(Object.keys(plain.properties as Json));
  // The model is still told every list and text limit the request no longer enforces.
  for (const [key, words] of [["maxItems", /At most \d+ items\.$/], ["maxLength", /At most \d+ characters\.$/]] as const) {
    const told = nodes(schema).filter(([, n]) => words.test(String(n.description)));
    expect(told).toHaveLength(nodes(plain).filter(([, n]) => typeof n[key] === "number").length);
    expect(told.length).toBeGreaterThan(0);
  }
  expect(schema).toMatchObject({ properties: { text: { description: "At most 4000 characters." } } });
}

beforeEach(() => {
  stubGeminiCoachEnv();
  stubEnv({ GEMINI_API_KEY: "test-gemini-key", TYPESAFE_API_KEY: "", COACH_PROVIDER: "", OPENROUTER_API_KEY: "", OPENROUTER_ATTESTED: "" });
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.resetModules(); });

describe("the coach's outgoing requests", () => {
  it("sends Gemini a schema without limits on the main model and on its fallback", async () => {
    const sent = stubProviders((url) => (url.includes(MAIN) ? refusal(503, "UNAVAILABLE") : geminiReply()));
    const res = await turn();
    expect(sent.map(modelOf)).toEqual([MAIN, FALLBACK]);
    expect(res.model?.modelId).toBe(FALLBACK);
    for (const s of sent) {
      expectLightSchema(s);
      expect(configOf(s)).toMatchObject({ responseMimeType: "application/json", temperature: 0.3, maxOutputTokens: 3072 });
    }
    expect(sent.map((s) => configOf(s).thinkingConfig)).toEqual([{ thinkingLevel: "MINIMAL" }, { thinkingLevel: "LOW" }]);
  });

  it("describes limits on both routes and keeps strict OpenRouter decoding and private routing", async () => {
    stubEnv(OPENROUTER_ENV);
    const sent = stubProviders((url) => (url.includes("openrouter.ai") ? refusal(402, "PAYMENT") : geminiReply()));
    const res = await turn();
    expect(sent).toHaveLength(2);
    expect(res.model).toMatchObject({ provider: "gemini", modelId: MAIN });
    const { strict, schema } = (sent[0].body.response_format as { json_schema: { strict: boolean; schema: Json } }).json_schema;
    expect(strict).toBe(true);
    expect(sent[0].body.provider).toEqual({ data_collection: "deny", zdr: true, require_parameters: true });
    expectDescribedLimits(schema);
    expect(schema).toMatchObject({ additionalProperties: false, properties: {
      calls: { items: { properties: { args: { type: "string", description: expect.any(String) } } } },
      actions: { items: { additionalProperties: false, properties: {
        kind: { enum: expect.arrayContaining(["routine_change"]) },
        numericArgs: { description: expect.stringMatching(/routine_change.*At most 11 items/) },
      } } },
    } });
    expect(modelOf(sent[1])).toBe(MAIN);
    expectLightSchema(sent[1]);
  });

  it("checks nested reply limits locally on the OpenRouter stream", async () => {
    stubEnv(OPENROUTER_ENV);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const reply = (n: number, reason = "") => {
      const content = JSON.stringify({ ...STEP, reason, suggestions: Array.from({ length: n }, () => ({ name: "rice" })) });
      return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\ndata: [DONE]\n\n`);
    };
    const ok = stubProviders(() => reply(8));
    await expect(turn()).resolves.toMatchObject({ model: { provider: "openrouter" } });
    expect(ok).toHaveLength(1);
    const rejected = stubProviders(() => reply(9));
    await expect(turn()).rejects.toMatchObject({ status: 503, code: "coach_unavailable" });
    expect(rejected).toHaveLength(1);
    // The app ignores reason on a final step. Only the original wire contract can catch this.
    stubProviders(() => reply(1, "x".repeat(201)));
    await expect(turn()).rejects.toMatchObject({ status: 503, code: "coach_unavailable" });
  });

  it("still refuses a reply that breaks a limit the request no longer enforces", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const rice = (count: number) => ({ ...STEP, suggestions: Array.from({ length: count }, () => ({ name: "rice" })) });
    stubProviders(() => geminiReply(rice(8)));
    await expect(turn()).resolves.toMatchObject({ model: { modelId: MAIN } });
    stubProviders(() => geminiReply(rice(9)));
    await expect(turn()).rejects.toMatchObject({ status: 503, code: "coach_unavailable" });
  });

  it.each([
    ["is over the text limit", () => geminiReply({ ...STEP, text: "a ".repeat(2001) })],
    ["is cut off", () => geminiChunk(JSON.stringify(STEP).slice(0, 40), "MAX_TOKENS")],
  ])("asks the same model three times, then gives up, when every reply %s", async (_why, reply) => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const sent = stubProviders(reply);
    await expect(turn()).rejects.toMatchObject({ status: 503, code: "coach_unavailable" });
    expect(sent.map(modelOf)).toEqual([MAIN, MAIN, MAIN]);
  });

  it("uses the next reply when only the first one is cut off", async () => {
    let first = true;
    const sent = stubProviders(() => {
      if (!first) return geminiReply();
      first = false;
      return geminiChunk(JSON.stringify(STEP).slice(0, 40), "MAX_TOKENS");
    });
    await expect(turn()).resolves.toMatchObject({ model: { modelId: MAIN } });
    expect(sent.map(modelOf)).toEqual([MAIN, MAIN]);
  });
});

describe("scripts/coach-gemini-check.ts", () => {
  it("sends both models the request the coach sends, and fails when one of them refuses it", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const wire = (sent: Sent[]) => sent.map((s) => [s.url, s.body.generationConfig]);
    const live = stubProviders((url) => (url.includes(MAIN) ? refusal(503, "UNAVAILABLE") : geminiReply()));
    await turn();
    const check = stubProviders(() => geminiReply());
    const { checkCoachGemini } = await import("@/scripts/coach-gemini-check");
    expect(await checkCoachGemini()).toBe(0);
    expect(wire(check)).toEqual(wire(live));
    expect(log).toHaveBeenCalledTimes(2);

    stubProviders((url) => (url.includes(FALLBACK) ? refusal(400, "INVALID_ARGUMENT") : geminiReply()));
    expect(await checkCoachGemini()).toBe(1);
    expect(error.mock.calls.flat().join(" ")).toMatch(/gemini-3\.8-flash: FAILED .*gemini 400: INVALID_ARGUMENT/);
  });
});
