import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IntentResult } from "@/lib/coach/intent";
import { runTurn } from "@/tests/coach/fixtures/run-turn";
import { finalStep, lastCoachRow, makeDb, noClassify, TEST_ID, uid } from "./_w4c3_turn_harness";

const { sameNameRefIdsMock, systemOneMock } = vi.hoisted(() => ({ sameNameRefIdsMock: vi.fn(), systemOneMock: vi.fn() }));
vi.mock("@/lib/server/catalog-names", () => ({ sameNameRefIds: sameNameRefIdsMock }));
vi.mock("@/lib/ai/typesafe", () => ({
  choice: (instructions: string, criteria: Record<string, string>) => ({ type: "choice", instructions, criteria }),
  noul: (instructions: string) => ({ type: "noul", instructions }), systemOne: systemOneMock,
}));
vi.mock("@/lib/coach/suggest-policy", async (orig) => ({ ...await orig<typeof import("@/lib/coach/suggest-policy")>(),
  loadSuggestionEvidence: (await import("./fixtures/read-evidence")).clearEvidence }));

const ports = { searchFoods: async () => [{ foodRefId: uid("11"), name: "Blue pea crunch", brand: null,
  kcalPer100g: 167, proteinPer100g: 30, carbsPer100g: 5, fatPer100g: 3, prefStatus: null }] };
const advice = expect.objectContaining({ proposedRole: "protein", currentRole: null,
  reason: "The food is chiefly the meal's protein anchor.", requiresConfirmation: true });

describe("runTurn post-ground role advice", () => {
  beforeEach(() => {
    vi.stubEnv("COACH_ENABLED", "1");
    sameNameRefIdsMock.mockReset().mockResolvedValue([]);
    systemOneMock.mockReset().mockResolvedValue({ meal_component_role: {
      type: "choice", choice: "protein_anchor", confidence: 0.94,
      probabilities: { protein_anchor: 1, carb_source: 0, fat_source: 0,
        produce_or_free: 0, mixed_dish: 0, none: 0 } } });
  });
  afterEach(() => vi.unstubAllEnvs());
  it.each([
    ["fast path", "add Blue pea crunch to my eats list", true, "add_to_eats",
      { intent: "add_to_eats", confidence: 0.99, args: { name: "Blue pea crunch" },
        argConfidence: { name: 1 }, raw: {} as never } as IntentResult,
      async () => { throw new Error("the fast path must not call Gemini"); }],
    ["LLM final path", "keep Blue pea crunch away", undefined, "add_to_avoid", null,
      async () => finalStep("Adding Blue pea crunch to your Avoid list.",
        { actions: [{ kind: "add_to_avoid", name: "Blue pea crunch" }] })],
  ])("persists confirm-required role advice on the %s", async (_k, text, fastPath, kind, intent, gen) => {
    const d = makeDb();
    const res = await runTurn(d.client, d.client, "user-1", { threadId: null, messageId: TEST_ID, text }, {
      classifyIntent: intent ? vi.fn().mockResolvedValue(intent) as never : noClassify(),
      generate: vi.fn(gen) as never, ports, now: () => Date.parse("2026-09-20T16:00:00.000Z"), newId: () => "id-1",
    });
    expect([res.fastPath, res.actions]).toEqual([fastPath, [expect.objectContaining({ roleAdvice: advice })]]);
    expect((lastCoachRow(d.writes).tool_calls as { actions: unknown[] }).actions).toEqual([
      expect.objectContaining({ kind, roleAdvice: expect.objectContaining({ requiresConfirmation: true }) })]);
    expect(d.writes.filter((w) => w.table === "user_food_prefs")).toEqual([]);
  });
});
