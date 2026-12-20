import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GUT_CARD_ABSENT } from "@/lib/coach/actions/log-gut";
import type { ComposedMeal } from "@/lib/coach/compose";
import { HttpError } from "@/lib/server/auth";
import { emptyCoachPorts, makeFakeDb, runFakeTurn } from "@/tests/coach/_w4c1_db";

const UUID = (s: string) => `3f1b1a2c-0000-4000-8000-000000000${s}`;
const basePorts = { ...emptyCoachPorts, dayTotals: async () => ({ local_date: "2026-09-11", nutrients: [] }),
  getConstraints: async () => ({}) };
const emptyWithMessage = (message: string) => Object.defineProperties([] as unknown[], {
  message: { value: message }, toJSON: { value: () => ({ cards: [], message }) },
});
const partialCard = (kcal: number) => ({ wish: "dinner", slot: null, items: [],
  totals: { kcal, protein: 30, carbs: 40, fat: 12 } }) as unknown as ComposedMeal;

beforeEach(() => {
  vi.stubEnv("COACH_ENABLED", "1"); vi.stubEnv("TYPESAFE_API_KEY", "");
  vi.stubGlobal("fetch", vi.fn());
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function scripted(req: Record<string, unknown>, steps: unknown[],
  ports: Record<string, unknown> = {}, extra: Record<string, unknown> = {},
  db = makeFakeDb().client, userId = "u1") {
  const generate = vi.fn();
  for (const step of steps) generate.mockResolvedValueOnce(step);
  const result = await runFakeTurn(db, userId, req as never, {
    generate: generate as never, ports: { ...basePorts, ...ports } as never, now: () => 0, newId: () => UUID("502"), ...extra,
  });
  return {
    result, generate, blocks: result.messages.at(-1)?.blocks ?? [],
    content: result.messages.at(-1)?.content ?? "",
    transcript: (generate.mock.calls[1]?.[0]?.payload?.parts ?? []).map((p: { text?: string }) => p.text ?? "").join("\n"),
  };
}

describe("gut check-in card inside a coach turn (F-031)", () => {
  const gutReq = (text: string) => ({
    threadId: null, messageId: UUID("501"), text, now: "2026-09-19T10:00:00-06:00", tz: "America/Denver",
  });
  it.each([
    ["tool call", "my stomach is acting up", [{ kind: "tool", calls: [{ name: "gut_checkin", args: {} }] },
      { kind: "final", text: "Sorry to hear that. How is your gut today?" }], "2026-09-19", null],
    ["structured log_gut", "log a flare for my gut", [{ kind: "final", text: "Tap how your gut is.",
      actions: [{ kind: "log_gut", stringArgs: ["flare"] }] }], "2026-09-19", "Tap good, iffy or flare on the card to log it."],
    ["earlier date", "yesterday my gut was iffy", [{ kind: "final", text: "Tap how it was.",
      actions: [{ kind: "log_gut", date: "2026-09-18", stringArgs: ["iffy"] }] }], "2026-09-18", null],
  ])("%s shows the card and logs nothing", async (_l, text, steps, date, expectedText) => {
    const { result, blocks, content } = await scripted(gutReq(text), steps);
    expect(blocks).toEqual([{ kind: "gut_checkin", v: 1, id: expect.any(String), date }]);
    expect(result.actions).toEqual([]);
    if (expectedText) expect(content).toContain(expectedText);
  });

  it("never tells the user to tap an absent card or reports a discarded card as delivered", async () => {
    const held = await scripted(gutReq("show options and log a gut check in"), [
      { kind: "tool", calls: [{ name: "quick_replies", args: { options: ["Yes", "No"] } }] },
      { kind: "final", text: "Let's log your check-in.", actions: [{ kind: "log_gut", stringArgs: ["iffy"] }] },
    ]);
    if (held.content.includes("Tap good, iffy or flare on the card")) {
      expect(held.blocks).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "gut_checkin" })]));
    }
    if (!held.blocks.some((b) => b.kind === "gut_checkin")) expect(held.content).toContain(GUT_CARD_ABSENT);
    expect(held.result.actions).toEqual([]);
    const both = await scripted(gutReq("my gut is iffy, what should I do?"), [
      { kind: "tool", calls: [{ name: "quick_replies", args: { options: ["Yes", "No"] } }, { name: "gut_checkin", args: {} }] },
      { kind: "final", text: "Tap how your gut is on the card." },
    ]);
    expect(both.transcript).toContain("tool: gut_checkin");
    if (!both.blocks.some((b) => b.kind === "gut_checkin")) {
      const report = both.transcript.match(/tool: gut_checkin\n([^\n]*)/)?.[1];
      expect(JSON.parse(report ?? "{}")).not.toMatchObject({ ok: true, block: "gut_checkin" });
    }
  });
});

describe("comparison card and empty suggestions inside a coach turn", () => {
  const NO_SNACK = "I couldn't find a snack option that fits your food rules yet. "
    + "Try another idea, or name a food you would like and I will build around it.";
  const REVIEW = "Review your existing food rules before getting recipe suggestions.";
  const REFUSAL = "I'm sorry, I cannot fulfill that request.";
  const sReq = { threadId: null, messageId: UUID("011"), text: "two high protein snack ideas" };

  it("renders the Compare card from composed options with no network call", async () => {
    const { blocks } = await scripted({ threadId: null, messageId: UUID("010"), text: "compare two dinners" }, [
      { kind: "tool", calls: [{ name: "suggest_options", args: { kind: "meal", count: 2 } }] },
      { kind: "final", text: "Here are two dinners." },
    ], { suggest: async () => [partialCard(500), partialCard(640)] }, { newId: () => "id-1" });
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({ kind: "ui", root: { type: "card", title: "Compare" } });
    expect(JSON.stringify(blocks[0])).toContain("500");
    expect(JSON.stringify(blocks[0])).toContain("640");
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ["tool explanation over refusal", REFUSAL, async () => emptyWithMessage(NO_SNACK), NO_SNACK],
    ["user-facing HttpError over refusal", REFUSAL, async () => { throw new HttpError(409, "rule_review_required", REVIEW); }, REVIEW],
    ["model text on internal error", "I couldn't check that just now.", async () => { throw new Error("db down"); },
      "I couldn't check that just now."],
    ["model text when no explanation", "Nothing fits right now.", async () => [], "Nothing fits right now."],
  ])("empty suggestion: %s", async (_l, finalText, suggest, expected) => {
    const { result } = await scripted(sReq, [{ kind: "tool", calls: [{ name: "suggest_options", args: { kind: "snack", count: 2 } }] },
      { kind: "final", text: finalText }], { suggest }, { newId: () => "id-1" });
    expect(result.messages[1]?.content).toBe(expected);
  });

  it("handles suggest_options refusal beside get_entries without a retry round", async () => {
    const refuse = async () => { throw new HttpError(409, "rule_review_required", REVIEW); };
    const calls = [{ name: "suggest_options", args: { kind: "recipe", count: 2 } },
      { name: "get_entries", args: { date: "2026-09-11" } }];
    const dayEntries = vi.fn().mockResolvedValue([]);
    const kept = await scripted(sReq, [{ kind: "tool", calls }, { kind: "final", text: "You logged nothing yet today." },
      { kind: "final", text: "never asked for" }], { dayEntries, suggest: refuse }, { newId: () => "id-1" });
    expect(dayEntries).toHaveBeenCalledTimes(1);
    expect(kept.result.messages[1]?.content).toBe("You logged nothing yet today.");
    expect(kept.generate).toHaveBeenCalledTimes(2);
    const rep = await scripted(sReq, [{ kind: "tool", calls }, { kind: "final", text: REFUSAL },
      { kind: "final", text: "never asked for" }], { dayEntries, suggest: refuse }, { newId: () => "id-1" });
    expect(rep.result.messages[1]?.content).toBe(REVIEW);
    expect(rep.generate).toHaveBeenCalledTimes(2);
  });
});

describe("completed request-bound saved plan", () => {
  const title = "Sourdough toast, bacon & eggs";
  const read = { date: "2026-11-22", slots: [{ slot: "meal-4", label: "Meal 4", title, time: "08:00", state: "pending",
    items: ["75 g Bread, sourdough - 200 kcal", "75 g Bacon, pan-fried - 325 kcal", "75 g Eggs, cooked - 110 kcal"] }] };
  const poisoned = { kind: "final", text: `On November 22, your breakfast is ${title}.`, suggestions: [
    { name: "Bread, sourdough", grams: 75 }, { name: "Bacon, pan-fried", grams: 75 }, { name: "Eggs, cooked", grams: 75 }] };
  const planDb = () => makeFakeDb({ filterAnswer: false, answer: (q) => ({
    data: q.table === "constraint_profiles"
      ? [{ avoid_allergens: ["gluten"], avoid_food_ref_ids: [], banned_categories: [], custom_rules: [] }] : [], error: null,
  }) }).client;
  const runPlan = (dayPlan = read, extra: Record<string, unknown> = {}) => scripted(
    { threadId: null, messageId: UUID("001"), text: "What's my breakfast a week from today?",
      now: "2026-11-15T09:14:00Z", tz: "America/Los_Angeles", ...extra },
    [{ kind: "tool", calls: [{ name: "get_plan", args: { date: read.date } }] }, poisoned],
    { dayPlan: async () => dayPlan },
    { newId: () => UUID("001"), replyCheck: { searchFoods: async () => [], profileRules: async () => null } },
    planDb(), "u");

  it("reports forbidden authored meal without mirror reask, and guards empty reads", async () => {
    const ok = await runPlan();
    expect(ok.generate).toHaveBeenCalledTimes(1);
    expect(ok.content).toContain(title);
    expect(ok.content).toContain("75 g Bread, sourdough");
    expect(ok.content).toContain("Its foods were not re-checked against your current food rules.");
    expect(ok.content).not.toContain("couldn’t check");
    expect(ok.result).toMatchObject({ suggestions: [], actions: [], composed: [] });
    expect(ok.blocks).toEqual([]);
    expect(ok.result.messages.at(-1)).not.toHaveProperty("memory");

    const empty = await runPlan({ ...read, slots: [{ ...read.slots[0], items: [] }] });
    expect(empty.generate).toHaveBeenCalledTimes(2);
    expect(empty.content).toContain("couldn’t check");
    expect(empty.content).not.toContain("That is what your saved plan says");
    expect(empty.content).not.toContain("not re-checked");
    expect(empty.result).toMatchObject({ suggestions: [], actions: [] });
  });

  it.each([{ planSource: { title: "Toast", ingredients: ["bread"] } }, { planSkipped: ["Toast"] }])(
    "keeps the model path for attached plan context: %j", async (ctx) => {
      const { result, generate, content } = await runPlan(read, { surface: "plan", ...ctx });
      expect(generate).toHaveBeenCalledTimes(2);
      expect(result).toMatchObject({ suggestions: [], actions: [] });
      expect(content).not.toContain("That is what your saved plan says");
    });
});
