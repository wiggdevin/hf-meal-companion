import { afterEach, expect, it, vi } from "vitest";
import { z } from "zod";
import { generateStructured } from "./adapter";
import { capturePayload, coachTurnPayload } from "./gemini-payloads";
import { fakeAdmin, memoryAdmin } from "@/tests/helpers/coloc/lib/ai/_harness";

const sdk = vi.hoisted(() => ({ generate: vi.fn() }));
vi.mock("@google/genai", async (original) => ({
  ...await original<typeof import("@google/genai")>(),
  GoogleGenAI: class { models = { generateContent: sdk.generate }; },
}));
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });

const okSchema = z.object({ ok: z.boolean() });
const capture = () => capturePayload("textToItems", { text: "Return ok.", localDate: "2026-09-23" });

it.each([
  ["textToItems", "gemini-3.8-flash", "LOW"],
  ["coach", "gemini-3.6-flash", "MINIMAL"],
] as const)("passes the actual %s model into the SDK configuration", async (purpose, model, level) => {
  vi.stubEnv("GEMINI_API_KEY", "synthetic-test-key");
  sdk.generate.mockResolvedValue({ text: '{"ok":true}', usageMetadata: {} });
  const payload = purpose === "coach" ? coachTurnPayload(["Return ok."]) : capture();
  await generateStructured({ payload, userId: "synthetic-user", schema: okSchema, admin: memoryAdmin() });
  expect(sdk.generate).toHaveBeenCalledOnce();
  expect(sdk.generate).toHaveBeenCalledWith(expect.objectContaining({
    model, config: expect.objectContaining({ thinkingConfig: { thinkingLevel: level } }),
  }));
});

it.each([
  ["adds thinking tokens into output tokens", { promptTokenCount: 40, candidatesTokenCount: 10, thoughtsTokenCount: 25 }, 35],
  ["stays usage-known when thinking billed nothing", { promptTokenCount: 40, candidatesTokenCount: 10 }, 10],
])("%s", async (_name, usageMetadata, expectedOut) => {
  vi.stubEnv("GEMINI_API_KEY", "synthetic-test-key");
  sdk.generate.mockResolvedValue({ text: '{"ok":true}', usageMetadata });
  const results: { inputTokens: number; outputTokens: number; usageKnown?: boolean }[] = [];
  await generateStructured(
    { payload: capture(), userId: "synthetic-user", schema: okSchema, admin: memoryAdmin() },
    { onProviderResult: (_m, { inputTokens, outputTokens, usageKnown }) => results.push({ inputTokens, outputTokens, usageKnown }) },
  );
  expect(results).toEqual([{ inputTokens: 40, outputTokens: expectedOut, usageKnown: true }]);
});

it("feeds thinking-token cost into cost_estimate and the settled spend cap", async () => {
  vi.stubEnv("GEMINI_API_KEY", "synthetic-test-key");
  sdk.generate.mockResolvedValue({
    text: '{"ok":true}',
    usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 10, thoughtsTokenCount: 2000 },
  });
  const settled: number[] = [];
  const { calls, client } = fakeAdmin({ settled });
  await generateStructured({ payload: capture(), userId: "synthetic-user", schema: okSchema, admin: client as never });
  const expectedCost = (100 / 1_000_000) * 0.75 + (2010 / 1_000_000) * 3.75;
  const buggyCost = (100 / 1_000_000) * 0.75 + (10 / 1_000_000) * 3.75;
  expect(calls).toHaveLength(1);
  expect(calls[0].cost_estimate).toBeCloseTo(expectedCost, 6);
  expect(buggyCost).toBeLessThan(expectedCost / 10);
  expect(settled).toHaveLength(1);
  expect(settled[0]).toBeCloseTo(expectedCost, 6);
});
