// T4: coach & weekly review route to Gemini with attestation + timeout bounds (B-04, 2026-09-13).
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { generateStructured, MODELS, recentFailureCount, type GenerateDeps, type ProviderResult } from "@/lib/ai/adapter";
import { healthContextRefused } from "@/lib/ai/attestation";
import { coachTurnPayload } from "@/lib/ai/gemini-payloads";
import { GEMINI_COACH, GEMINI_FLASH } from "@/lib/ai/models";
import { PER_CALL_TIMEOUT_MS, turnStepWireSchema } from "@/lib/coach/turn";
import { writeWeeklyReview } from "@/lib/server/coach";
import { billingVerdict, canary } from "@/scripts/ai-canary";
import { runTurn } from "@/tests/coach/fixtures/run-turn";
import { emptyPorts, fakeDb, noClassify, okRows, stubEnv, type Write } from "./_w4c2_db";

const REQ = { threadId: null, messageId: "3f1b1a2c-0000-4000-8000-000000000010", text: "what should I eat" };
const HEALTHY = { constraint_profiles: [{ rev: 1, conditions: ["ulcerative colitis"], notes: null,
  avoid_allergens: ["gluten", "dairy", "apple"], avoid_food_ref_ids: [], banned_categories: [], custom_rules: [] }] };
const LOGGED = { nutrient_code: "energy_kcal", amount: 2000, items_with_value: 1, items_total: 1, coverage: 1 };
const ports = emptyPorts({ dayTotals: async () => ({ local_date: "2026-09-11", nutrients: [] }),
  activeTargets: async () => null, getConstraints: async () => ({ avoid_allergens: ["gluten", "dairy", "apple"] }) });

const db = (tables: Record<string, Record<string, unknown>[]> = {}) => fakeDb({
  tables: { ai_calls: [], coach_threads: [], coach_messages: [], gut_log: [], ...tables },
  filterTables: ["ai_calls"], spend: true,
  onInsert: (t, row) => (t === "ai_calls" && row.created_at === undefined ? { ...row, created_at: new Date().toISOString() } : row),
  rpc: async (name) => ({ data: name === "get_daily_totals" ? [LOGGED] : [], error: null }),
});
const finalStep = async (): Promise<ProviderResult> => ({
  text: JSON.stringify({ kind: "final", text: "eat rice", suggestions: [] }), inputTokens: 30, outputTokens: 15 });
const stubs = () => {
  const callGemini = vi.fn(finalStep);
  return { deps: { sleep: async () => {}, callGemini } as GenerateDeps, callGemini };
};
const loweredSchema = (mock: { mock: { calls: unknown[][] } }, at = 0) => mock.mock.calls[at][2] as Record<string, unknown>;
const aiCallRows = (writes: Write[]) => writes.filter((w) => w.table === "ai_calls");
const turn = (client: never, deps: GenerateDeps, text = REQ.text) => runTurn(client, client, "u1", { ...REQ, text }, {
  generate: (args) => generateStructured(args, deps), ports, now: () => 0, classifyIntent: noClassify(), newId: () => "id-1" });

describe("healthContextRefused", () => {
  afterEach(() => vi.unstubAllEnvs());
  const health = { conditions: ["ulcerative colitis"], notes: null };
  it.each([
    ["no conditions/notes", { conditions: [], notes: null }, "", "", false],
    ["policy switch unset", health, "", "1", true],
    ["notes only without switch", { conditions: [], notes: "low sodium" }, "", "1", true],
    ["switch set without attestation", health, "gemini", "", true],
    ["switch not gemini", health, "true", "1", true],
    ["switch and attestation set", health, "gemini", "1", false],
  ])("%s -> %s", (_name, profile, provider, attested, expected) => {
    stubEnv({ HEALTH_CONTEXT_PROVIDER: provider, GEMINI_BILLING_ATTESTED: attested });
    expect(healthContextRefused(profile)).toBe(expected);
  });
});

describe("runTurn through the real adapter", () => {
  beforeEach(() => vi.stubEnv("COACH_ENABLED", "1"));
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  it("routes a non-health turn to Gemini coach pin with flat lowered schema", async () => {
    const { client, writes } = db();
    const { deps, callGemini } = stubs();
    const res = await turn(client, deps);
    const schema = loweredSchema(callGemini);
    const keys = ["kind", "calls", "actions", "suggestions", "text", "memory", "reason"];
    expect(callGemini).toHaveBeenCalledTimes(1);
    expect((callGemini.mock.calls[0] as unknown[])[0]).toBe(GEMINI_COACH);
    expect(schema).toMatchObject({ type: "object", required: keys,
      properties: { kind: { type: "string", enum: ["tool", "final", "abort"] } } });
    expect(Object.keys(schema.properties as object)).toEqual(keys);
    expect(JSON.stringify(schema)).not.toMatch(/oneOf|anyOf|\$ref/);
    expect(okRows(writes)).toHaveLength(1);
    expect(okRows(writes)[0].row).toMatchObject({ provider: "google", model_id: GEMINI_COACH });
    expect(res.model).toEqual({ provider: "gemini", modelId: GEMINI_COACH });
  });

  it("maps a flat tool step back to the union and answers on the next round", async () => {
    const { client, writes } = db();
    const { deps, callGemini } = stubs();
    callGemini.mockResolvedValueOnce({ text: JSON.stringify({ kind: "tool",
      calls: [{ name: "get_day", args: { date: "2026-09-11" } }] }), inputTokens: 30, outputTokens: 15 })
      .mockResolvedValueOnce(await finalStep());
    const res = await turn(client, deps, "how did Monday go");
    expect(callGemini).toHaveBeenCalledTimes(2);
    expect(res.toolsUsed).toEqual(["get_day"]);
    expect(okRows(writes)).toHaveLength(2);
    expect(okRows(writes)[0].row).toMatchObject({ provider: "google", model_id: GEMINI_COACH });
  });

  it.each([
    ["switch off", HEALTHY, { HEALTH_CONTEXT_PROVIDER: "" }, REQ.text],
    ["switch on, attestation missing", HEALTHY, { HEALTH_CONTEXT_PROVIDER: "gemini", GEMINI_BILLING_ATTESTED: "" }, REQ.text],
    ["non-health text, attestation off (R3)", {}, { GEMINI_BILLING_ATTESTED: "" }, "I have colitis, what can I eat"],
  ])("refuses with 503 nous_unconfirmed: %s", async (_name, tables, env, text) => {
    stubEnv(env);
    const { client, writes } = db(tables);
    const { deps, callGemini } = stubs();
    await expect(turn(client, deps, text)).rejects.toMatchObject({ status: 503, code: "nous_unconfirmed" });
    expect(callGemini).not.toHaveBeenCalled();
    expect(aiCallRows(writes)).toHaveLength(0);
  });

  it("lets a health-context turn reach Gemini when switched on and attested", async () => {
    stubEnv({ HEALTH_CONTEXT_PROVIDER: "gemini", GEMINI_BILLING_ATTESTED: "1" });
    const { client, writes } = db(HEALTHY);
    const { deps, callGemini } = stubs();
    const res = await turn(client, deps);
    expect(callGemini).toHaveBeenCalledTimes(1);
    expect(okRows(writes)[0].row).toMatchObject({ provider: "google", model_id: GEMINI_COACH });
    expect(res.model).toEqual({ provider: "gemini", modelId: GEMINI_COACH });
  });

  it("refuses weekly review when attestation is off", async () => {
    vi.stubEnv("HEALTH_CONTEXT_PROVIDER", "");
    const { client } = db();
    const { deps, callGemini } = stubs();
    await expect(writeWeeklyReview(client, "u1", "2026-09-07",
      { generate: (args) => generateStructured(args, deps), latestEstimate: async () => null }))
      .rejects.toMatchObject({ status: 503, code: "nous_unconfirmed" });
    expect(callGemini).not.toHaveBeenCalled();
  });

  it("answers 503 coach_unavailable on invalid step schema without opening circuit", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const { client, writes } = db();
    const { deps, callGemini } = stubs();
    callGemini.mockImplementation(async () => ({ text: JSON.stringify({ kind: "final" }), inputTokens: 30, outputTokens: 15 }));
    await expect(turn(client, deps)).rejects.toMatchObject({ status: 503, code: "coach_unavailable" });
    expect(callGemini).toHaveBeenCalledTimes(3);
    expect(okRows(writes)).toHaveLength(0);
    expect(aiCallRows(writes)).toHaveLength(1);
    expect(aiCallRows(writes)[0].row).toMatchObject({ status: "schema_invalid" });
    expect(logged).toHaveBeenCalledWith("coach generation failed",
      { provider: "google", modelId: GEMINI_COACH, error: { name: "Error", message: expect.stringContaining("schema") } });
    expect(await recentFailureCount(client, "google")).toBe(0);
  });

  it("opens the circuit on real provider failures and tries fallback model", async () => {
    const { client } = db();
    const { deps, callGemini } = stubs();
    callGemini.mockRejectedValue(new Error("boom: the provider did not answer"));
    for (let i = 0; i < 5; i += 1) {
      await expect(turn(client, deps)).rejects.toMatchObject({ status: 503, code: "coach_unavailable" });
    }
    expect(await recentFailureCount(client, "google")).toBe(5);
    expect(callGemini).toHaveBeenCalledTimes(15);
    await expect(turn(client, deps)).rejects.toMatchObject({ status: 503, code: "coach_unavailable" });
    expect(callGemini).toHaveBeenCalledTimes(18);
  });
});

describe("writeWeeklyReview through the real adapter", () => {
  it("routes the review to Gemini and persists its model id", async () => {
    const { client, writes } = db();
    const { deps, callGemini } = stubs();
    callGemini.mockResolvedValueOnce({ text: JSON.stringify({ wentWell: "protein", focus: "meal_timing" }),
      inputTokens: 30, outputTokens: 15 });
    await writeWeeklyReview(client, "u1", "2026-09-07",
      { generate: (args) => generateStructured(args, deps), latestEstimate: async () => null });
    expect(callGemini).toHaveBeenCalledTimes(1);
    expect(loweredSchema(callGemini)).toMatchObject({ type: "object", required: ["wentWell", "focus"] });
    expect(okRows(writes)[0].row).toMatchObject({ provider: "google", model_id: GEMINI_COACH });
    expect(writes.find((w) => w.table === "coach_messages")!.row).toMatchObject({ model_id: GEMINI_COACH });
    expect(MODELS.weeklyReview).toBe(GEMINI_COACH);
  });
});

describe("scripts/ai-canary.ts", () => {
  const DOC = path.join(process.cwd(), "docs", "ai-data-handling.md");
  const hash = () => createHash("sha256").update(readFileSync(DOC)).digest("hex");
  const DOC_HASH = hash();
  const PAID = "paid (no free-tier quota signal)";
  const UNPAID = "UNPAID — free-tier quota reported";
  const AMBIGUOUS = "quota exceeded — unpaid OR rate-capped; re-run in a minute";

  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  it.each([
    [true, '{"ok":true}', PAID, 0, true],
    [false, "free tier quota exceeded", UNPAID, 1, false],
    [true, "{}", AMBIGUOUS, 0, false],
  ])("exits %i for billing=%s without modifying docs/ai-data-handling.md", async (ok, detail, billing, exitCode, checkLog) => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    const report = await canary(async () => ({ probe: { ok, latencyMs: 5, detail }, billing }));
    expect(report.exitCode).toBe(exitCode);
    expect(hash()).toBe(DOC_HASH);
    if (checkLog) expect(log).toHaveBeenCalledWith("docs/ai-data-handling.md is not written by this canary; update it by hand.");
  });

  it.each([
    ["429 Too Many Requests: You exceeded your current quota, please check your plan and billing details.", AMBIGUOUS],
    ["RESOURCE_EXHAUSTED: generate_content_free_tier_requests quota exceeded", UNPAID],
    ["Billing is not enabled for this project", UNPAID],
  ])("billingVerdict classifies %s", (detail, expected) => expect(billingVerdict(detail)).toBe(expected));

  it("reads Google's quota wording as UNPAID", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    const detail = "429 RESOURCE_EXHAUSTED: You exceeded your current quota for generate_content_free_tier_requests.";
    const report = await canary(async () => ({ probe: { ok: false, latencyMs: 8, detail }, billing: billingVerdict(detail) }));
    expect(report.exitCode).toBe(1);
    expect(report.results[0].billing).toBe(UNPAID);
    expect(errors.mock.calls.flat().join(" ")).toContain("unpaid project");
  });

  it("has no filesystem import and probes every distinct pinned model", async () => {
    expect(readFileSync(path.join(process.cwd(), "scripts", "ai-canary.ts"), "utf8")).not.toMatch(/node:fs|writeFile|writeFileSync/);
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    const probed: string[] = [];
    const report = await canary(async (m) => { probed.push(m); return { probe: { ok: true, latencyMs: 1, detail: '{"ok":true}' }, billing: PAID }; });
    expect(probed.sort()).toEqual([GEMINI_COACH, GEMINI_FLASH].sort());
    expect(report.exitCode).toBe(0);
  });
});

describe("route override and call deadline", () => {
  it("rejects a half-filled override at type level and invalid model at runtime", async () => {
    const { client, writes } = db();
    const { deps, callGemini } = stubs();
    type Args = Parameters<typeof generateStructured>[0];
    // @ts-expect-error a route is a provider AND its model id, or no route at all.
    const half: Args = { payload: coachTurnPayload(["hi"]), userId: "u1", schema: turnStepWireSchema, admin: client, route: { provider: "google" } };
    expect(half.route).toEqual({ provider: "google" });
    await expect(generateStructured({ payload: coachTurnPayload(["hi"]), userId: "u1", schema: turnStepWireSchema,
      admin: client, route: { provider: "google", modelId: "not-a-gemini-model" } }, deps))
      .rejects.toThrow("model 'not-a-gemini-model' is not served by provider 'google'");
    expect(callGemini).not.toHaveBeenCalled();
    expect(okRows(writes)).toHaveLength(0);
  });

  it("bounds each call below wall clock and records timeout on a hanging provider", async () => {
    const { TURN_LIMITS } = await import("@/lib/coach/turn");
    expect(PER_CALL_TIMEOUT_MS).toBeGreaterThan(0);
    expect(PER_CALL_TIMEOUT_MS).toBeLessThan(TURN_LIMITS.wallClockMs);
    vi.useFakeTimers();
    try {
      const { client, writes } = fakeDb({ spend: true });
      const callGemini = vi.fn(() => new Promise<never>(() => {}));
      const p = generateStructured({ payload: coachTurnPayload(["hi"]), userId: "u1", admin: client,
        schema: z.object({ ok: z.boolean() }), timeoutMs: 50 } as never, { callGemini: callGemini as never });
      const settled = expect(p).rejects.toThrow();
      await vi.advanceTimersByTimeAsync(10_000);
      await settled;
      expect(aiCallRows(writes).map((w) => w.row.status)).toContain("timeout");
    } finally { vi.useRealTimers(); }
  }, 20_000);
});
