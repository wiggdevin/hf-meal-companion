/** "I had a burger instead": what the server reads, what it hands to the phone, and what the turn says. */
import { describe, expect, it, vi } from "vitest";
import { coachActionWireSchemaFor, groundActions } from "@/lib/coach/actions";
import { logMeal } from "@/lib/coach/actions/log-meal";
import { marksFirst } from "@/lib/coach/actions/mark-eaten";
import { buildSystemPrompt } from "@/lib/coach/prompt";
import { heuristic } from "@/lib/coach/verify";
import { groundPorts } from "./action-golden/ground-corpus";
import { emptyCoachPorts, makeFakeDb, runFakeTurn } from "./_w4c1_db";

const DAY = "2027-03-08", NO_RULES = { avoid_allergens: [], banned_categories: [], avoid_food_ref_ids: [], conditions: [], custom_rules: [], notes: "" };
const log = (over: object = {}) => ({ kind: "log_meal", date: DAY, slot: "meal-2", title: "Chicken", items: [{ name: "chicken", grams: 150 }], ...over });
const ground = async (...actions: object[]) => groundActions("u1", actions as never, NO_RULES, groundPorts());

describe("on the server", () => {
  it("reads the provider's shape, and takes no other number for it", async () => {
    const read = (over: object) => coachActionWireSchemaFor(DAY).parse(log(over)) as { instead?: unknown };
    expect(read({ numericArgs: [1], stringArgs: ["12:30"] })).toEqual(log({ instead: 1, at: "12:30" })); expect(read({})).not.toHaveProperty("instead"); expect(read({ instead: true }).instead).toBe(true);
    for (const [instead, kept] of [[1, true], [true, true], [0, undefined], [false, undefined], [150, undefined], [undefined, undefined]] as const) expect(((await ground(log({ instead }))).actions[0] as { instead?: true }).instead, String(instead)).toBe(kept);
  });
  it("is about a planned meal only", async () => {
    for (const slot of ["snack", "post-refuel", "extra"]) expect((await ground(log({ slot, instead: 1 }))).actions[0], slot).not.toHaveProperty("instead");
  });
  it("says so on the card and in the history", async () => {
    const [plain, instead] = (await ground(log(), log({ instead: 1 }))).actions as Parameters<typeof logMeal.card.title>[0][]; expect([logMeal.card.title(plain), logMeal.card.title(instead)]).toEqual(["Logged meal 2", "Logged meal 2, in place of the plan"]);
    expect(logMeal.history(instead)).toContain(" meal-2 in place of the plan → "); expect(logMeal.history(plain)).not.toContain("place"); expect(logMeal.replay.safeParse(instead).data).toMatchObject({ instead: true }); expect(logMeal.replay.safeParse({ ...instead, instead: 1 }).success).toBe(false);
    expect(buildSystemPrompt({ today: DAY, constraints: NO_RULES })).toMatch(/numericArgs: \[1\] when it was that meal, in\n\s+place of what is planned: "I had a burger instead"/);
  });
  it("marks no planned meal that something else took the place of", () => {
    const mark = (kind: string, over: object = {}) => ({ kind, date: DAY, slot: "meal-2", ...over }), kinds = (...list: { kind: string }[]) => marksFirst(list).map((a) => a.kind);
    expect(kinds(log({ instead: 1 }), mark("mark_eaten"), mark("mark_not_eaten"))).toEqual(["log_meal"]); expect(kinds(log({ instead: 0 }), mark("mark_eaten"))).toEqual(["mark_eaten", "log_meal"]);
    expect(marksFirst<{ kind: string }>([mark("mark_eaten", { slot: "meal-1", more: ["meal-2", "meal-3"] }), log({ instead: 1 })])).toMatchObject([{ slot: "meal-1" }, { slot: "meal-3" }, { kind: "log_meal" }]);
    expect(kinds(log({ instead: 1 }), mark("mark_eaten", { slot: "meal-1" }), mark("mark_eaten", { date: "2027-03-07" }))).toEqual(["mark_eaten", "mark_eaten", "log_meal"]);
  });
});

it("hands the log over in a turn, and keeps the answer when a mark was sent along", async () => {
  vi.stubEnv("COACH_ENABLED", "1"); vi.stubEnv("TYPESAFE_API_KEY", "");
  try {
    const said = "Logged 150 g chicken for Meal 2, in place of the plan.";
    const out = await runFakeTurn(makeFakeDb({}).client, "u-i1", { threadId: null, messageId: crypto.randomUUID(), text: "I had chicken instead for lunch", now: `${DAY}T18:00:00.000Z`, tz: "UTC" } as never,
      { generate: vi.fn().mockResolvedValue({ kind: "final", text: said, suggestions: [{ name: "chicken", grams: 150 }], actions: [log({ numericArgs: [1] }), { kind: "mark_eaten", date: DAY, slot: "meal-2" }] }) as never,
        ports: { ...emptyCoachPorts, ...groundPorts(), dayTotals: async () => ({ local_date: DAY, nutrients: [] }) } as never, now: () => 0,
        verifyReply: (async ({ reply, actions }: { reply: string; actions: never[] }) => ({ flagged: heuristic(reply, actions), p: null })) as never }) as unknown as { actions: object[]; messages: { role: string; content: string }[] };
    expect(out.actions).toMatchObject([{ kind: "log_meal", slot: "meal-2", instead: true }]); expect(out.actions).toHaveLength(1); const answer = out.messages.findLast((m) => m.role === "assistant")!.content; expect(answer).toContain(said); expect(answer).not.toContain("did not mark");
  } finally { vi.unstubAllEnvs(); }
});
