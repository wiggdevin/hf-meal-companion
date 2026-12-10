/** Generative cards inside a real coach turn with a scripted model: the card words pass the same claim checks as the reply. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runTurn } from "@/tests/coach/fixtures/run-turn";

function db() {
  const api = () => {
    const chain: Record<string, unknown> = {};
    Object.assign(chain, {
      select: () => chain, eq: () => chain, neq: () => chain, lte: () => chain, in: () => chain,
      is: () => chain, gte: () => chain, order: () => chain, limit: () => chain,
      maybeSingle: async () => ({ data: null, error: null }),
      single: async () => ({ data: null, error: null }),
      then: (resolve: (v: { data: unknown[]; error: null }) => unknown) =>
        Promise.resolve({ data: [], error: null }).then(resolve),
      insert: () => chain, update: () => chain,
    });
    return chain;
  };
  return { from: () => api(), rpc: async () => ({ data: [], error: null }) } as never;
}

const ports = {
  dayTotals: async () => ({ local_date: "2026-09-19", nutrients: [] }),
  weekTotals: async () => [],
  activeTargets: async () => ({ kcal_train: 2200, protein_g: 135 }),
  latestEstimate: async () => ({ status: "burn_in", tdeeKcal: null }),
  searchFoods: async () => [],
  getConstraints: async () => ({}),
  recentGut: async () => [],
  newDraftId: () => "draft-1",
};

async function turn(text: string, steps: Record<string, unknown>[]) {
  const generate = vi.fn();
  for (const step of steps) generate.mockResolvedValueOnce(step);
  const result = await runTurn(db(), db(), "u1", {
    threadId: null, messageId: "3f1b1a2c-0000-4000-8000-000000000501", text,
    now: "2026-09-19T10:00:00-06:00", tz: "America/Denver",
  }, {
    classifyIntent: vi.fn().mockResolvedValue(null) as never,
    verifyReply: vi.fn().mockResolvedValue({ flagged: false, p: null }) as never,
    generate: generate as never, ports, now: () => 0,
    newId: () => "3f1b1a2c-0000-4000-8000-000000000502",
  });
  return { result, blocks: result.messages.at(-1)?.blocks ?? [],
    modelTranscript: (generate.mock.calls[1]?.[0]?.payload?.parts ?? [])
      .map((part: { text?: string }) => part.text ?? "").join("\n") };
}

describe("a generative card inside a coach turn", () => {
  beforeEach(() => {
    vi.stubEnv("COACH_ENABLED", "1");
    vi.stubEnv("TYPESAFE_API_KEY", "");
    vi.stubGlobal("fetch", vi.fn());
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("shows the card the coach asked for", async () => {
    const { blocks } = await turn("how is my day going", [
      { kind: "tool", calls: [{ name: "show_card", args: { parts: [{ part: "note", text: "Lunch is the next step." }] } }] },
      { kind: "final", text: "Here is where your day stands." },
    ]);
    expect(blocks).toEqual([expect.objectContaining({ kind: "ui" })]);
  });

  it("drops a card whose words claim an action nobody took", async () => {
    const { result, blocks } = await turn("how is my day going", [
      { kind: "tool", calls: [{ name: "show_card", args: { parts: [{ part: "note", text: "I logged your lunch for you." }] } }] },
      { kind: "final", text: "Here is where your day stands." },
    ]);
    expect(blocks).toEqual([]);
    expect(result.actions).toEqual([]);
  });
});
