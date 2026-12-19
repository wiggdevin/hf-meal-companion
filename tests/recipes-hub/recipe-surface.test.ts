import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runTurn } from "@/tests/coach/fixtures/run-turn";
import { RECIPE_SURFACE_GUIDANCE, surfaceGuidance } from "@/lib/coach/recipe-surface";
import { coachTurnRequestSchema, threadKindFor } from "@/lib/coach/types";

/** A filtering client double, as in tests/coach/run-turn-draft-context.test.ts. */
function db(tables: Record<string, Record<string, unknown>[]>) {
  return {
    rpc: async () => ({ data: [], error: null }),
    from: (table: string) => {
      const filters: Record<string, unknown> = {}; let limit = 1000;
      const result = () => ({ error: null, data: (tables[table] ?? []).filter((r) => Object.entries(filters)
        .every(([k, v]) => r[k] === v || (k === "deleted_at" && v === null && r[k] === undefined))).slice(0, limit) });
      const chain = {
        select: () => chain, gte: () => chain, lte: () => chain, order: () => chain, in: () => chain, neq: () => chain,
        update: () => chain, eq: (k: string, v: unknown) => { filters[k] = v; return chain; },
        is: (k: string, v: unknown) => { filters[k] = v; return chain; }, limit: (n: number) => { limit = n; return chain; },
        maybeSingle: async () => ({ data: result().data[0] ?? null, error: null }),
        single: async () => ({ data: result().data[0] ?? null, error: null }),
        insert: (row: Record<string, unknown>) => { (tables[table] ??= []).push(row); return chain; },
        then: (resolve: (v: unknown) => unknown) => Promise.resolve(result()).then(resolve),
      };
      return chain;
    },
  } as never;
}
const ports = {
  dayTotals: async () => ({ local_date: "2026-09-20", nutrients: [] }), weekTotals: async () => [],
  activeTargets: async () => ({ kcal_train: 2200, protein_g: 135 }),
  latestEstimate: async () => ({ status: "burn_in", tdeeKcal: null }), searchFoods: async () => [],
  getConstraints: async () => ({ avoid_allergens: [] }), recentGut: async () => [], newDraftId: () => "draft-1",
};
const base = { threadId: null, messageId: "3f1b1a2c-0000-4000-8000-000000000041", text: "Any hearty soup?" };
const attachment = { kind: "barcode", v: 1, gtin14: "00012345678905", foodRefId: "3f1b1a2c-0000-4000-8000-000000000043",
  revisionId: "71", localDate: "2026-09-19", slot: "meal-2", scannedAt: "2026-09-19T16:00:00.000Z" };

describe("the recipe widget's coach surface", () => {
  it.each([
    [{ ...base, surface: "recipes" }, true],
    [{ ...base, surface: "recipes", planSource: { title: null, ingredients: ["leek", "potato"] } }, true],
    [{ ...base, surface: "recipes", planSlot: "meal-2" }, false],
    [{ ...base, surface: "recipes", historySourceThreadId: "3f1b1a2c-0000-4000-8000-000000000042" }, false],
    [{ ...base, text: "", attachment }, true], [{ ...base, text: "", surface: "recipes", attachment }, false],
  ])("validates request shape %#", (payload, ok) => expect(coachTurnRequestSchema.safeParse(payload).success).toBe(ok));
  it("stores threads as private plan threads and carries portion/safety guidance", () => {
    expect([threadKindFor("recipes"), threadKindFor("plan"), threadKindFor(undefined)]).toEqual(["plan", "plan", "chat"]);
    const text = RECIPE_SURFACE_GUIDANCE.join("\n");
    for (const re of [/remaining calories/, /estimate/, /2 slices/, /Never say a dish is safe for an allergy/, /Emit NO actions/])
      expect(text).toMatch(re);
    expect([surfaceGuidance(undefined), surfaceGuidance("plan")]).toEqual([[], []]);
  });
});
describe("recipe-widget turn execution", () => {
  beforeEach(() => { vi.stubEnv("COACH_ENABLED", "1"); vi.stubEnv("TYPESAFE_API_KEY", ""); });
  afterEach(() => vi.unstubAllEnvs());
  const runAt = async (surface: "recipes" | undefined, id: string,
    text = "A friend is cooking lasagna, how much can I eat?", extra = {}) => {
    const tables: Record<string, Record<string, unknown>[]> = {};
    const generate = vi.fn().mockResolvedValueOnce({ kind: "final", text: "About 1 slice fits." });
    const result = await runTurn(db(tables), db(tables), "u1", {
      threadId: null, messageId: `3f1b1a2c-0000-4000-8000-0000000000${id}`, text, ...(surface ? { surface } : {}),
      ...(extra as object) }, { generate: generate as never, ports, now: () => 0, newId: () => `3f1b1a2c-0000-4000-8000-0000000001${id}` });
    expect(generate).toHaveBeenCalledTimes(1);
    return { text: (generate.mock.calls[0][0] as { payload: { parts: { text: string }[] } }).payload.parts[0].text, tables, result };
  };
  it("adds recipe block before user words, leaves Coach clean, and skips fast path", async () => {
    const { text, tables } = await runAt("recipes", "51");
    expect([text.indexOf("RECIPE WIDGET") > -1, text.indexOf("RECIPE WIDGET") < text.lastIndexOf("USER: ")]).toEqual([true, true]);
    expect(tables.coach_threads?.[0]).toMatchObject({ kind: "plan" });
    expect((await runAt(undefined, "52")).text).not.toContain("RECIPE WIDGET");
    const classifyIntent = vi.fn().mockResolvedValue({ intent: "shift_schedule", confidence: 0.99,
      args: { minutes: 30, direction: "later", scope: "remaining" }, argConfidence: {}, raw: {} });
    const tables2: Record<string, Record<string, unknown>[]> = {};
    const generate = vi.fn().mockResolvedValueOnce({ kind: "final", text: "ok" });
    const res = await runTurn(db(tables2), db(tables2), "u1", { threadId: null, messageId: "3f1b1a2c-0000-4000-8000-000000000061",
      surface: "recipes", text: "move my meals 30 minutes later", now: "2026-09-19T10:00:00-06:00", tz: "America/Denver" },
    { classifyIntent: classifyIntent as never, generate: generate as never, ports, now: () => 0,
      newId: () => "3f1b1a2c-0000-4000-8000-000000000062" });
    expect([res.fastPath, res.actions, generate.mock.calls.length]).toEqual([undefined, [], 1]);
  });
});
