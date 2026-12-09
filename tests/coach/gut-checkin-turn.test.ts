/**
 * F-031 inside a real coach turn, with a scripted model (no live call, no network): the coach's
 * gut_checkin tool call or a structured log_gut action from the model both end in the good/iffy/
 * flare card. Neither logs anything: only the person's tap on the card does
 * (tests/coach/gut-checkin-card.test.tsx).
 */
import { GUT_CARD_ABSENT } from "@/lib/coach/actions/log-gut";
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

describe("the gut check-in card inside a coach turn (F-031)", () => {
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

  it("shows the card when the coach calls gut_checkin, and logs nothing", async () => {
    const { result, blocks } = await turn("my stomach is acting up", [
      { kind: "tool", calls: [{ name: "gut_checkin", args: {} }] },
      { kind: "final", text: "Sorry to hear that. How is your gut today?" },
    ]);
    expect(blocks).toEqual([{ kind: "gut_checkin", v: 1, id: expect.any(String), date: "2026-09-19" }]);
    expect(result.actions).toEqual([]);
  });

  it("turns a structured log_gut from the model into the card, and logs nothing", async () => {
    const { result, blocks } = await turn("log a flare for my gut", [
      { kind: "final", text: "Tap how your gut is.", actions: [{ kind: "log_gut", stringArgs: ["flare"] }] },
    ]);
    expect(blocks).toEqual([{ kind: "gut_checkin", v: 1, id: expect.any(String), date: "2026-09-19" }]);
    expect(result.actions).toEqual([]);
    expect(result.messages.at(-1)?.content).toContain("Tap good, iffy or flare on the card to log it.");
  });

  it("keeps the earlier day the model's log_gut names", async () => {
    const { blocks } = await turn("yesterday my gut was iffy", [
      { kind: "final", text: "Tap how it was.", actions: [{ kind: "log_gut", date: "2026-09-18", stringArgs: ["iffy"] }] },
    ]);
    expect(blocks).toMatchObject([{ kind: "gut_checkin", date: "2026-09-18" }]);
  });
});

describe("F-031 block slot", () => {
  beforeEach(() => {
    vi.stubEnv("COACH_ENABLED", "1");
    vi.stubEnv("TYPESAFE_API_KEY", "");
    vi.stubGlobal("fetch", vi.fn());
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it("does not tell a user to tap an absent check-in card if another block holds the slot", async () => {
    const { result, blocks } = await turn("show options and log a gut check in", [
      { kind: "tool", calls: [{ name: "quick_replies", args: { options: ["Yes", "No"] } }] },
      { kind: "final", text: "Let's log your check-in.", actions: [{ kind: "log_gut", stringArgs: ["iffy"] }] },
    ]);
    const content = result.messages.at(-1)?.content ?? "";
    if (content.includes("Tap good, iffy or flare on the card")) {
      expect(blocks).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "gut_checkin" })]));
    }
    if (!blocks.some((block) => block.kind === "gut_checkin")) expect(content).toContain(GUT_CARD_ABSENT);
    expect(result.actions).toEqual([]);
  });

  it("delivers a check-in tool's card, rather than acknowledging a card that was discarded", async () => {
    const { blocks, modelTranscript } = await turn("my gut is iffy, what should I do?", [
      { kind: "tool", calls: [
        { name: "quick_replies", args: { options: ["Yes", "No"] } },
        { name: "gut_checkin", args: {} },
      ] },
      { kind: "final", text: "Tap how your gut is on the card." },
    ]);
    expect(modelTranscript).toContain("tool: gut_checkin");
    if (!blocks.some(block => block.kind === "gut_checkin")) {
      const report = modelTranscript.match(/tool: gut_checkin\n([^\n]*)/)?.[1];
      expect(JSON.parse(report ?? "{}")).not.toMatchObject({ ok: true, block: "gut_checkin" });
    }
  });
});
