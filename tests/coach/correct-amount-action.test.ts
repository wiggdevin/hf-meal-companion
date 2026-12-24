/** The coach corrects the amount of foods in a logged meal: what the server reads, what it asks back, and what the turn keeps. */
import { describe, expect, it, vi } from "vitest";
import { actionSpecFor, coachActionWireSchemaFor, groundActions } from "@/lib/coach/actions";
import { correctAmount } from "@/lib/coach/actions/correct-amount";
import { buildSystemPrompt } from "@/lib/coach/prompt";
import { actionsInScope } from "@/lib/coach/scope";
import { groundPorts } from "./action-golden/ground-corpus";
import { emptyCoachPorts, makeFakeDb, runFakeTurn } from "./_w4c1_db";

const LUNCH = "3f1b1a2c-0000-4000-8000-0000000000aa", OTHER = "3f1b1a2c-0000-4000-8000-0000000000bb", DAY = "2027-03-08";
const ground = (input: object, over: object = { knownEntries: async () => new Map([[LUNCH, "Lunch at 12:30"]]) }) => groundActions("u1", [{ kind: "correct_amount", entryId: LUNCH, ...input }] as never, {} as never, groundPorts(over as never));
const asks = async (input: object, over?: object) => { const out = await ground(input, over); expect(out.actions, JSON.stringify(input)).toEqual([]); return out.clarifications.join(" "); };

describe("on the server", () => {
  it("keeps the meal, the foods and their new grams, to a tenth", async () => {
    expect((await ground({ items: [{ name: "Chicken breast", grams: 200 }, { name: "rice", grams: 75.46 }, { name: "salt", grams: 0.02 }] })).actions).toEqual([{ actionId: "g1", flagged: [], kind: "correct_amount", entryId: LUNCH, what: "Lunch at 12:30", foods: [{ name: "Chicken breast", grams: 200 }, { name: "rice", grams: 75.5 }, { name: "salt", grams: 0.1 }] }]);
  });
  it("asks back, and corrects nothing, when it cannot know", async () => {
    for (const items of [undefined, []]) expect(await asks({ items })).toBe("Which food in Lunch at 12:30 was it, and how much?");
    for (const grams of [undefined, 0]) expect(await asks({ items: [{ name: "rice", grams: 80 }, { name: "Chicken", grams }] })).toBe("How much Chicken was it? I cannot take a food out of a logged meal: for that, delete Lunch at 12:30 and log it again without it.");
    expect(await asks({ entryId: OTHER, items: [{ name: "rice", grams: 80 }] })).toContain("which one do you mean?"); expect(await asks({ items: [{ name: "rice", grams: 80 }] }, { knownEntries: undefined })).toContain("could not check your entries");
  });
  it("reads the provider's shape, and no meal without its id", () => {
    const read = (over: object) => coachActionWireSchemaFor(DAY).safeParse({ kind: "correct_amount", entryId: LUNCH, items: [{ name: "Rice", grams: 80 }], ...over });
    expect(read({}).data).toEqual({ kind: "correct_amount", entryId: LUNCH, items: [{ name: "Rice", grams: 80 }] });
    for (const bad of [{ entryId: undefined }, { entryId: "lunch" }, { items: [{ name: "Rice", grams: -5 }] }, { items: Array.from({ length: 9 }, () => ({ name: "Rice", grams: 80 })) }]) expect(read(bad).success, JSON.stringify(bad)).toBe(false);
  });
  it("replays only what the server made, and says on the card and in the history what changed", async () => {
    const a = (await ground({ items: [{ name: "chicken breast", grams: 200 }] })).actions[0] as never, { card, history, replay } = correctAmount;
    expect(replay!.safeParse(a).success).toBe(true); expect(replay!.safeParse({ ...(a as object), foods: [] }).success).toBe(false); expect(actionSpecFor("correct_amount")).toBe(correctAmount);
    expect([card.title(a), card.pending!(a), card.lines!(a)]).toEqual(["Corrected Lunch at 12:30", "Correcting Lunch at 12:30", [{ name: "Chicken breast", grams: 200 }]]); expect(history(a)).toBe(` ${LUNCH} Lunch at 12:30 → chicken breast 200 g`);
  });
  it("belongs to the main coach and to the Today page, and tells the model how", () => {
    expect([undefined, "today", "body", "foods"].map((page) => actionsInScope([{ kind: "correct_amount" as const }], (page && { kind: "page", page }) as never).length)).toEqual([1, 1, 0, 0]);
    expect(buildSystemPrompt({ today: DAY, constraints: { avoid_allergens: [], banned_categories: [], avoid_food_ref_ids: [], conditions: [], custom_rules: [], notes: "" } })).toMatch(/correct_amount \{ entryId, items \}[\s\S]*Never delete the meal and log\s+it again for this/);
  });
});

describe("in a turn", () => {
  const turn = async (text: string, action: object, user: string) => {
    vi.stubEnv("COACH_ENABLED", "1"); vi.stubEnv("TYPESAFE_API_KEY", "");
    try {
      const out = await runFakeTurn(makeFakeDb({}).client, user, { threadId: null, messageId: crypto.randomUUID(), text: "the chicken at lunch was 200 g", now: `${DAY}T18:00:00.000Z`, tz: "UTC", recentEntries: [{ entryId: LUNCH, what: "Lunch at 12:30" }] } as never,
        { generate: vi.fn().mockResolvedValue({ kind: "final", text, actions: [action] }) as never, ports: { ...emptyCoachPorts, dayTotals: async () => ({ local_date: DAY, nutrients: [] }) } as never, now: () => 0 }) as unknown as { actions: object[]; messages: { role: string; content: string }[] };
      return { actions: out.actions, answer: out.messages.findLast((x) => x.role === "assistant")!.content };
    } finally { vi.unstubAllEnvs(); }
  };
  const items = [{ name: "Chicken breast", grams: 200 }], said = "Corrected the chicken to 200 g.";
  it("hands the correction to the phone, and keeps the words of the answer", async () => {
    expect(await turn(said, { kind: "correct_amount", entryId: LUNCH, items }, "u-c1")).toEqual({ actions: [expect.objectContaining({ kind: "correct_amount", entryId: LUNCH, what: "Lunch at 12:30", foods: items })], answer: said });
  });
  it("never says that it is corrected when it is not", async () => {
    for (const [action, why, user] of [[{ kind: "correct_amount", entryId: OTHER, items }, "which one do you mean?", "u-c2"], [{ kind: "correct_amount", entryId: LUNCH, items: [{ name: "Chicken breast", grams: 0 }] }, "How much Chicken breast was it?", "u-c3"]] as const) {
      const { actions, answer } = await turn(said, action, user); expect(actions).toEqual([]); expect(answer).toContain(why); expect(answer).not.toContain("Corrected");
    }
  });
});
