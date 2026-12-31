import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComposedMeal } from "@/lib/coach/compose";
import type { Intent, IntentResult } from "@/lib/coach/intent";
import { askSource, withSource } from "@/lib/coach/source";
import { pilotRecipes } from "@/lib/recipe-catalog/pilot";
import { HttpError } from "@/lib/server/auth";
import { runTurn } from "@/tests/coach/fixtures/run-turn";
import { makeFakeDb, savedAssistant, type Row } from "./_w4c1_db";

const { sameNameRefIdsMock, systemOneMock } = vi.hoisted(() => ({ sameNameRefIdsMock: vi.fn(), systemOneMock: vi.fn() }));
vi.mock("@/lib/server/catalog-names", () => ({ sameNameRefIds: sameNameRefIdsMock }));
vi.mock("@/lib/ai/typesafe", () => ({
  choice: (instructions: string, criteria: Record<string, string>) => ({ type: "choice", instructions, criteria }),
  noul: (instructions: string) => ({ type: "noul", instructions }),
  systemOne: (p: { state: unknown; questions: unknown; purpose: string }, o?: object) =>
    systemOneMock(p.state, p.questions, { ...o, purpose: p.purpose }),
}));

const THREAD = "3f1b1a2c-0000-4000-8000-0000000000aa";
const MESSAGE = "3f1b1a2c-0000-4000-8000-000000000010";
const REF_ONE = "3f1b1a2c-0000-4000-8000-000000000011";
const REF_TWO = "3f1b1a2c-0000-4000-8000-000000000012";
const NOW = new Date("2026-09-19T16:00:00.000Z").getTime();

const ports = { searchFoods: async () => [{
  foodRefId: REF_ONE, name: "Watermelon, raw", brand: null,
  kcalPer100g: 30, proteinPer100g: 0.6, carbsPer100g: 7.6, fatPer100g: 0.2, prefStatus: null,
}] };
const card = (i: number, shortfallNote?: string): ComposedMeal => ({
  wish: `Option ${i}`, slot: null, items: [], totals: { kcal: 300, protein: 25, carbs: 30, fat: 9 },
  target: { kcal: 300, protein: 25, carbs: 30, fat: 9 }, flagged: [], fitsTarget: true,
  ...(shortfallNote ? { shortfallNote } : {}),
});
const answers = (confidence: number, over: Record<string, unknown> = {}) => ({
  intent: { type: "choice", choice: "suggest_options", confidence },
  suggest_kind: { type: "choice", choice: "meal", confidence: 0.97 },
  suggest_count: { type: "choice", choice: "3", confidence: 0.97 },
  suggest_slot: { type: "choice", choice: "none", confidence: 0.97 },
  fit_remaining: { type: "noul", noul: 0.05 }, mentions_specific_foods: { type: "noul", noul: 0.05 },
  mentions_size: { type: "noul", noul: 0.05 }, ...over,
});
const cls = <I extends Intent>(
  intent: I, args: Extract<IntentResult, { intent: I }>["args"], conf = 0.97, argConf: Record<string, number> = {},
) => ({ intent, confidence: conf, args, argConfidence: argConf, raw: {} as never }) as unknown as Extract<IntentResult, { intent: I }>;
const shift = (conf = 0.97, argConf: Record<string, number> = {}) =>
  cls("shift_schedule", { minutes: 30, direction: "later", scope: "remaining" }, conf, argConf);
const sug = (kind: "meal" | "snack" | "recipe", count: number, fitRemaining: boolean, conf = 0.97, ac = 0.97) =>
  cls("suggest_options", { kind, count, fitRemaining }, conf, { kind: ac, count: ac, fitRemaining: ac });
const noGemini = (msg = "Gemini must not run") => vi.fn(() => { throw new Error(msg); });
const replyText = (r: Awaited<ReturnType<typeof runTurn>>) => r.messages.at(-1)?.content;

async function turn(text: string, opts: {
  tables?: Record<string, Row[]>; threadId?: string | null;
  planningSlot?: "meal-1" | "meal-2" | "meal-3" | "meal-4" | "meal-5" | "meal-6"; surface?: "plan";
  intent?: unknown; classifyIntent?: ReturnType<typeof vi.fn>; generate?: ReturnType<typeof vi.fn>;
  ports?: Record<string, unknown>; live?: boolean; blocks?: object;
} = {}) {
  const db = makeFakeDb({ tables: opts.tables });
  const generate = opts.generate ?? noGemini();
  const classifyIntent = opts.classifyIntent ?? (opts.intent !== undefined ? vi.fn().mockResolvedValue(opts.intent) : undefined);
  const req = {
    threadId: opts.threadId ?? null, messageId: MESSAGE, text, now: "2026-09-19T10:00:00-06:00", tz: "America/Denver",
    ...(opts.planningSlot ? { planningSlot: opts.planningSlot } : {}), ...(opts.surface ? { surface: opts.surface } : {}),
  };
  const result = await runTurn(db.client, db.client, "u1", req, {
    ...(opts.live ? {} : { classifyIntent: (classifyIntent ?? vi.fn().mockResolvedValue(null)) as never }),
    generate: generate as never, ports: opts.ports ?? ports, ...(opts.blocks ? { blocks: opts.blocks } : {}), now: () => NOW, newId: () => "id-1",
  });
  return { ...db, result, generate, classifyIntent };
}

describe("coach mechanical intent fast path", () => {
  beforeEach(() => {
    vi.stubEnv("COACH_ENABLED", "1");
    vi.stubEnv("TYPESAFE_API_KEY", "");
    sameNameRefIdsMock.mockReset().mockResolvedValue([]);
    systemOneMock.mockReset();
  });
  afterEach(() => vi.unstubAllEnvs());

  it("returns complete shared recipes as a read-only recipe block", async () => {
    const recipe = { ...pilotRecipes()[0], eligibility: { status: "eligible" as const, reasons: [] } };
    const suggest = vi.fn().mockResolvedValue({ candidates: [recipe], noResultReasons: [] });
    const { result, writes, generate } = await turn("find a chicken stew recipe",
      { intent: sug("recipe", 3, false), generate: noGemini("Recipe discovery must stay deterministic"), ports: { ...ports, suggest } });
    expect([result.composed, result.actions]).toEqual([[], []]);
    expect(result.messages.at(-1)?.blocks).toMatchObject([{ kind: "recipe_results", recipes: [recipe] }]);
    expect(suggest).toHaveBeenCalledWith("u1", { kind: "recipe", count: 3, fitRemaining: false, wish: "find a chicken stew recipe" });
    expect(writes.filter((r) => ["log_entries", "plan_days"].includes(r.table))).toEqual([]);
    expect(generate).not.toHaveBeenCalled();
  });

  it("returns a grounded 30-minute shift without calling Gemini and keeps Jev-only fast path", async () => {
    const { result, writes, generate } = await turn("move my meals 30 minutes later", { intent: shift() });
    const JEV = { ai: true, source: "jev", purpose: "coach-intent" };
    expect(result).toMatchObject({
      fastPath: true, intent: "shift_schedule", provenance: JEV,
      actions: [{ kind: "shift_schedule", date: "2026-09-19", minutes: 30, scope: "remaining" }],
      model: { modelId: "" }, timings: { model: 0 },
    });
    expect(replyText(result)).toBe("Moving your remaining meals 30 minutes later.");
    expect(result.messages.at(-1)?.provenance).toEqual(JEV);
    expect(result.messages[0]).not.toHaveProperty("provenance");
    expect(savedAssistant(writes)?.tool_calls).toMatchObject({ provenance: JEV });
    expect(writes.filter((w) => w.table === "coach_messages")).toHaveLength(2);
    expect(generate).not.toHaveBeenCalled();

    vi.stubEnv("GEMINI_BILLING_ATTESTED", "");
    const noAttest = await turn("move my meals 30 minutes later", { intent: shift() });
    expect(noAttest.result).toMatchObject({ fastPath: true, intent: "shift_schedule" });
    expect(noAttest.generate).not.toHaveBeenCalled();
  });

  it("uses the real runTurn classifier for shift_schedule, Eats suggestions, and snack suggestions", async () => {
    vi.stubEnv("TYPESAFE_API_KEY", "test-key");
    systemOneMock.mockResolvedValueOnce({
      intent: { choice: "shift_schedule", confidence: 1 },
      direction: { choice: "later", confidence: 1 }, scope: { choice: "remaining", confidence: 1 },
    });
    const sh = await turn("move all my meals by 30 minutes", { live: true });
    expect(systemOneMock).toHaveBeenCalledOnce();
    expect(sh.generate).not.toHaveBeenCalled();
    expect(sh.result).toMatchObject({
      fastPath: true, intent: "shift_schedule",
      actions: [{ kind: "shift_schedule", minutes: 30, scope: "remaining" }], timings: { model: 0 },
    });

    const cards5 = Array.from({ length: 5 }, (_, i) => ({ ...card(i + 1), allItemsOnEats: true }));
    const sug5 = vi.fn().mockResolvedValue(cards5);
    systemOneMock.mockResolvedValueOnce(answers(0.97, { suggest_count: { type: "choice", choice: "5" } }));
    const e5 = await turn("make me 5 suggestions from my eats list", { live: true, ports: { ...ports, suggest: sug5 } });
    expect(e5.result).toMatchObject({ fastPath: true, intent: "suggest_options", composed: cards5,
      toolsUsed: ["suggest_options"], actions: [], timings: { model: 0 } });
    expect(replyText(e5.result)).toBe("Here are 5 meal options from your Favorites.");
    expect(sug5).toHaveBeenCalledWith("u1", { kind: "meal", count: 5, fitRemaining: false });
    expect(e5.writes.filter((w) => w.table === "coach_messages")).toHaveLength(2);
    expect(e5.generate).not.toHaveBeenCalled();

    const cards3 = [1, 2, 3].map((i) => card(i));
    const sug3 = vi.fn().mockResolvedValue(cards3);
    systemOneMock.mockResolvedValueOnce(answers(0.97, {
      suggest_kind: { type: "choice", choice: "snack", confidence: 0.97 }, fit_remaining: { type: "noul", noul: 0.99 },
    }));
    const sn = await turn("suggest a snack that fits my remaining macros", { live: true, ports: { ...ports, suggest: sug3 } });
    expect(sn.result).toMatchObject({ fastPath: true, intent: "suggest_options", composed: cards3, toolsUsed: ["suggest_options"] });
    expect(replyText(sn.result)).toBe("Here are 3 snacks that fit what you have left today.");
    expect(sug3).toHaveBeenCalledWith("u1", { kind: "snack", count: 3, fitRemaining: true });
    expect(sn.generate).not.toHaveBeenCalled();
  });

  it("leaves a question about a recipe or a post to the model, and classifies only the question", async () => {
    const suggest = vi.fn(), generate = vi.fn(async () => ({ kind: "final", text: "Noted." })), about = askSource("Post", "I can't do eggs anymore", "swap");
    const { result, classifyIntent } = await turn(withSource("Suggest three snacks", about), { intent: sug("snack", 3, true), generate, ports: { ...ports, suggest } });
    expect([suggest.mock.calls.length, generate.mock.calls.length, result.fastPath, replyText(result)]).toEqual([0, 1, undefined, "Noted."]);
    expect(classifyIntent).toHaveBeenCalledWith("Suggest three snacks", expect.anything());
  });

  it("keeps a Plan-sheet meal request on its named slot with app provenance", async () => {
    const suggest = vi.fn().mockResolvedValue([{ ...card(1), allItemsOnEats: true }]);
    const { result, writes, generate, classifyIntent } = await turn(
      "Suggest three meal options for Meal 4 (meal-4) on 2026-09-30 that fit my remaining macros.",
      { planningSlot: "meal-4", surface: "plan", intent: sug("snack", 3, true, 0.99, 0.99), ports: { ...ports, suggest } },
    );
    expect(suggest).toHaveBeenCalledWith("u1", { kind: "meal", count: 3, fitRemaining: true, slot: "meal-4" });
    expect(result).toMatchObject({ fastPath: true, intent: "suggest_options", toolsUsed: ["suggest_options"],
      provenance: { ai: false, source: "app" } });
    expect(replyText(result)).toContain("meal options");
    expect(replyText(result)).not.toContain("snack");
    expect(result.messages.at(-1)?.provenance).toEqual({ ai: false, source: "app" });
    expect(savedAssistant(writes)?.tool_calls).toMatchObject({ provenance: { ai: false, source: "app" } });
    expect(classifyIntent).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
    expect(writes.filter((w) => ["plan_days", "log_entries"].includes(w.table))).toEqual([]);
  });

  it("pins the Plan sheet's slot on High protein pick and avoids snack copy on empty meal", async () => {
    const suggest = vi.fn().mockResolvedValue([]);
    await turn("Suggest three meal options for Meal 2 (meal-2) on 2026-09-19 that fit my remaining macros. "
      + "Prioritize protein. Do not put a meal in the plan until I choose one.",
    { surface: "plan", intent: sug("meal", 3, false), ports: { ...ports, suggest } });
    expect(suggest).toHaveBeenCalledWith("u1", { kind: "meal", count: 3, fitRemaining: true, slot: "meal-2" });
    const empty = await turn("Suggest three meal options for Meal 4", {
      planningSlot: "meal-4", surface: "plan", classifyIntent: noGemini("no"), ports: { ...ports, suggest: async () => [] },
    });
    expect(empty.result.composed).toEqual([]);
    expect(replyText(empty.result)).toContain("meal option");
    expect(replyText(empty.result)).not.toContain("snack");
  });

  it.each([
    ["Eats false", "suggest two meal options", sug("meal", 2, false, 0.91, 0.95),
      async () => [{ ...card(1), allItemsOnEats: true }, { ...card(2), allItemsOnEats: false }],
      "Here are 2 meal options that fit your day."],
    ["Eats unknown", "suggest two meal options", sug("meal", 2, false, 0.91, 0.95),
      async () => [{ ...card(1), allItemsOnEats: true }, { ...card(2) }],
      "Here are 2 meal options that fit your day."],
    ["executor failure", "suggest three meal options", sug("meal", 3, false, 0.91, 0.95),
      async () => { throw new Error("catalog unavailable"); },
      "I couldn't build those suggestions right now. Please try again."],
    ["shortfall note", "make me 5 suggestions from my eats list",
      cls("suggest_options", { kind: "meal", count: 5, fitRemaining: false }),
      async () => [card(1, "1 of 5 fit your remaining macros")],
      "Here is 1 option to review. 1 of 5 fit your remaining macros."],
    ["zero cards", "suggest a snack that fits my remaining macros",
      cls("suggest_options", { kind: "snack", count: 3, fitRemaining: true }), async () => [],
      "There are no calories left in today's target for a snack."],
  ] as const)("handles suggestion %s without Gemini", async (_label, text, intent, suggest, expected) => {
    const { result, generate } = await turn(text, { intent, ports: { ...ports, suggest } });
    expect(replyText(result)).toBe(expected);
    expect(result.model.modelId).toBe("");
    expect(generate).not.toHaveBeenCalled();
  });

  it.each([
    ["mixed recipe + log", "Find stew ideas and log the soup I ate", sug("recipe", 3, false)],
    ["0.94 mutating", "move my meals 30 minutes later", shift(0.94, { minutes: 1, direction: 0.99, scope: 0.99 })],
    ["0.96 with 0.85 arg", "move my meals 30 minutes later", shift(0.96, { minutes: 1, direction: 0.99, scope: 0.85 })],
    ["missing minutes", "move my meals later", cls("shift_schedule", { direction: "later", scope: "remaining", missing: ["minutes"] })],
    ["ungrounded food", "add moon melon to my avoid list", cls("add_to_avoid", { name: "moon melon" })],
  ] as const)("falls through to Gemini on %s", async (label, text, intent) => {
    const generate = vi.fn().mockResolvedValue({ kind: "final", text: "LLM reply" });
    const suggest = vi.fn();
    const { result } = await turn(text, {
      intent, generate, ports: label === "ungrounded food" ? { searchFoods: async () => [] } : { ...ports, suggest },
    });
    expect(result.fastPath).toBeUndefined();
    expect(generate).toHaveBeenCalledOnce();
    if (label === "mixed recipe + log") expect(suggest).not.toHaveBeenCalled();
    if (label === "missing minutes") {
      expect(result.actions).not.toContainEqual(expect.objectContaining({ kind: "shift_schedule" }));
      expect(generate.mock.calls[0][0].payload.parts[0].text)
        .toContain("Likely intent: shift_schedule (0.97), direction=later, scope=remaining, missing=minutes");
    }
    if (label === "ungrounded food") expect(result.actions).toEqual([]);
  });

  it.each([
    ["named-food wish", "a chicken wrap that fits my macros",
      { fit_remaining: { type: "noul", noul: 0.99 }, mentions_specific_foods: { type: "noul", noul: 0.99 } }, 0.97],
    ["low-confidence suggestion", "make me 5 suggestions from my eats list", { suggest_count: { type: "choice", choice: "5" } }, 0.89],
  ] as const)("live classifier falls through to Gemini for a %s", async (_label, text, extra, conf) => {
    vi.stubEnv("TYPESAFE_API_KEY", "test-key");
    systemOneMock.mockResolvedValueOnce(answers(conf, extra)).mockResolvedValue(null);
    const [generate, suggest] = [vi.fn().mockResolvedValue({ kind: "final", text: "Ideas" }), vi.fn()];
    const { result } = await turn(text, { live: true, generate, ports: { ...ports, suggest } });
    expect(result.fastPath).toBeUndefined();
    expect(suggest).not.toHaveBeenCalled();
    expect(generate).toHaveBeenCalledOnce();
  });

  it("injects low-confidence hint, omits hint when null, grounds add_to_avoid, and yields after question", async () => {
    const gen1 = vi.fn().mockResolvedValue({ kind: "final", text: "Which meals?" });
    expect((await turn("move my meals 30 minutes", { intent: shift(0.61), generate: gen1 })).result.fastPath).toBeUndefined();
    expect(gen1.mock.calls[0][0].payload.parts[0].text).toContain("Likely intent: shift_schedule (0.61), minutes=30");

    const gen2 = vi.fn().mockResolvedValue({ kind: "final", text: "Tell me more." });
    await turn("help me", { intent: null, generate: gen2 });
    expect(gen2.mock.calls[0][0].payload.parts[0].text).not.toContain("Likely intent:");

    const gen4 = vi.fn().mockResolvedValue({ kind: "final", text: "Your workout is on Tuesday." });
    expect((await turn("move leg day back 30 minutes", { intent: shift(0.99), generate: gen4 })).result).toMatchObject({ actions: [] });
    expect(gen4.mock.calls[0][0].payload.parts[0].text, "no word of moving the meals").not.toContain("Likely intent:");
    const gen5 = vi.fn().mockResolvedValue({ kind: "final", text: "How long did it take?" });
    for (const text of ["benching 100 kg today", "I weigh 82 kg today"]) await turn(text, { intent: cls("log_weight", { kg: 82 }, 0.61), generate: gen5 });
    expect(gen5.mock.calls.map(([call]) => call.payload.parts[0].text.includes("Likely intent: log_weight")), "a weight that they lifted is no body weight").toEqual([false, true]);

    const gen6 = vi.fn().mockResolvedValue({ kind: "final", text: "Here is your plan." }), unclear = { intent: "show_chart", confidence: 0.95, args: { missing: ["chart"] }, argConfidence: {}, raw: {} };
    await turn("show my training this week", { intent: unclear, generate: gen6 });
    expect(gen6.mock.calls[0][0].payload.parts[0].text, "the plan or a chart: no hint").not.toContain("Likely intent:");

    sameNameRefIdsMock.mockResolvedValue([REF_ONE, REF_TWO]);
    const avoid = await turn("add watermelon to my avoid list", { intent: cls("add_to_avoid", { name: "watermelon" }) });
    expect(avoid.result.fastPath).toBe(true);
    expect(avoid.result.actions[0]).toMatchObject({ kind: "add_to_avoid", foodRefId: REF_ONE, alsoFoodRefIds: [REF_TWO] });
    expect(avoid.classifyIntent).toHaveBeenCalledWith("add watermelon to my avoid list", {
      now: "2026-09-19T16:00:00.000Z", userId: "u1", foodsMentioned: ["watermelon"],
    });

    const gen3 = vi.fn().mockResolvedValue({ kind: "final", text: "Which meals?" });
    const afterQ = await turn("30 minutes", { threadId: THREAD, intent: shift(), generate: gen3, tables: {
      coach_threads: [{ id: THREAD, user_id: "u1", kind: "chat", summary: null }],
      coach_messages: [
        { id: "old-u", thread_id: THREAD, user_id: "u1", role: "user", content: "move my meals", seq: 1, tool_calls: [] },
        { id: "old-a", thread_id: THREAD, user_id: "u1", role: "assistant", content: "How many minutes later?", seq: 2, tool_calls: [] },
      ],
    } });
    expect(afterQ.result.fastPath).toBeUndefined();
    expect(gen3).toHaveBeenCalledOnce();
  });

  it("tells a connected app what it may not read, and not to try again", async () => {
    const readBody = async () => { throw new HttpError(403, "forbidden", "This connection may not read sleep, training and body data."); };
    const { result } = await turn("show my sleep this week", { intent: { intent: "show_chart", confidence: 0.98, args: { chart: "sleep_trend", days: 7 }, argConfidence: {}, raw: {} }, blocks: { readBody } });
    expect([result.fastPath, replyText(result)]).toEqual([true, "This connection may not read sleep, training and body data."]);
  });
});
