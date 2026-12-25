/** "I ate lunch": what the server reads, the order it hands to the phone, and what the turn says. */
import { describe, expect, it, vi } from "vitest";
import { actionSpecFor, claimsAction, coachActionWireSchemaFor, groundActions } from "@/lib/coach/actions";
import { markEaten, markNotEaten, marksFirst } from "@/lib/coach/actions/mark-eaten";
import { buildSystemPrompt } from "@/lib/coach/prompt";
import { actionsInScope } from "@/lib/coach/scope";
import { groundPorts } from "./action-golden/ground-corpus";
import { heuristic } from "@/lib/coach/verify";
import { emptyCoachPorts, makeFakeDb, runFakeTurn } from "./_w4c1_db";

const DAY = "2027-03-08", NEXT = "2027-03-09", at = { training: { plan: undefined, today: DAY } };
const ground = (kind: string, date: string) => groundActions("u1", [{ kind, date, slot: "meal-2" }] as never, {} as never, groundPorts(at as never));

describe("on the server", () => {
  it("marks a meal of today or of an earlier day, never one that is still to come", async () => {
    for (const date of [DAY, "2027-03-01"]) expect(await ground("mark_eaten", date)).toMatchObject({ actions: [{ kind: "mark_eaten", date, slot: "meal-2", flagged: [] }], clarifications: [] });
    expect(await ground("mark_eaten", NEXT)).toMatchObject({ actions: [], clarifications: ["Tue, Mar 9 has not come yet, so I did not mark Meal 2."] });
    expect(await ground("mark_not_eaten", NEXT), "a mark that was made by mistake").toMatchObject({ actions: [{ kind: "mark_not_eaten", date: NEXT }], clarifications: [] });
  });
  it("reads the provider's shape for a meal slot and a real date only", () => {
    const read = (over: object) => coachActionWireSchemaFor(DAY).safeParse({ kind: "mark_eaten", date: DAY, slot: "meal-2", ...over });
    expect(read({}).data).toEqual({ kind: "mark_eaten", date: DAY, slot: "meal-2" });
    for (const bad of [{ slot: "snack" }, { slot: "lunch" }, { date: "yesterday" }, { slot: undefined }]) expect(read(bad).success, JSON.stringify(bad)).toBe(false);
  });
  it("puts the marks first, so that a food on top of a meal does not stand in its way", () => {
    const kinds = (...list: string[]) => marksFirst(list.map((kind, i) => ({ kind, i }))).map((a) => `${a.kind} ${a.i}`);
    expect(kinds("log_meal", "mark_eaten", "log_water", "mark_not_eaten")).toEqual(["mark_eaten 1", "mark_not_eaten 3", "log_meal 0", "log_water 2"]); expect(kinds("log_meal")).toEqual(["log_meal 0"]);
  });
  it("says on the card and in the history which meal it was", () => {
    const a = { actionId: "a", flagged: [], date: DAY, slot: "meal-2" as const }, eaten = { ...a, kind: "mark_eaten" as const }, off = { ...a, kind: "mark_not_eaten" as const };
    expect([markEaten.card.title(eaten), markEaten.card.pending!(eaten), markEaten.history(eaten)]).toEqual(["Marked meal 2 on Mon, Mar 8 as eaten", "Marking meal 2 on Mon, Mar 8 as eaten", " meal-2 on 2027-03-08"]);
    expect([markNotEaten.card.title(off), markNotEaten.card.pending!(off)]).toEqual(["Marked meal 2 on Mon, Mar 8 as not eaten", "Marking meal 2 on Mon, Mar 8 as not eaten"]);
    expect([actionSpecFor("mark_eaten"), actionSpecFor("mark_not_eaten")]).toEqual([markEaten, markNotEaten]); expect(markEaten.replay!.safeParse(eaten).success).toBe(true); expect(markEaten.replay!.safeParse({ ...eaten, slot: "snack" }).success).toBe(false);
  });
  it("belongs to the main coach, to Today and to the meal pages, and tells the model how", () => {
    expect([undefined, "today", "body"].map((page) => actionsInScope([{ kind: "mark_eaten" as const }, { kind: "mark_not_eaten" as const }], (page && { kind: "page", page }) as never).length)).toEqual([2, 2, 0]);
    expect(buildSystemPrompt({ today: DAY, constraints: { avoid_allergens: [], banned_categories: [], avoid_food_ref_ids: [], conditions: [], custom_rules: [], notes: "" } })).toMatch(/mark_eaten \{ date, slot \}[\s\S]*mark_not_eaten \{ date, slot \}[\s\S]*Marked Meal 2 as eaten/);
  });
  it("counts words as a claim when they say that a meal was marked", () => {
    for (const said of ["Marked Meal 2 as eaten.", "I've marked your lunch as eaten.", "I marked the slot."]) expect(claimsAction(said), said).toBe(true);
    for (const said of ["Meal 2 is marked as eaten already.", "Your lunch has a mark.", "Marked improvement this week."]) expect(claimsAction(said), said).toBe(false);
  });
});

describe("in a turn", () => {
  const turn = async (text: string, actions: object[], user: string) => {
    vi.stubEnv("COACH_ENABLED", "1"); vi.stubEnv("TYPESAFE_API_KEY", "");
    try {
      const out = await runFakeTurn(makeFakeDb({}).client, user, { threadId: null, messageId: crypto.randomUUID(), text: "I ate lunch", now: `${DAY}T18:00:00.000Z`, tz: "UTC" } as never,
        { generate: vi.fn().mockResolvedValue({ kind: "final", text, actions }) as never, ports: { ...emptyCoachPorts, dayTotals: async () => ({ local_date: DAY, nutrients: [] }) } as never, now: () => 0,
          verifyReply: (async ({ reply, actions: kept }: { reply: string; actions: never[] }) => ({ flagged: heuristic(reply, kept), p: null })) as never }) as unknown as { actions: object[]; messages: { role: string; content: string }[] };
      return { actions: out.actions, answer: out.messages.findLast((x) => x.role === "assistant")!.content };
    } finally { vi.unstubAllEnvs(); }
  };
  const said = "Marked Meal 2 as eaten.", mark = (date: string) => ({ kind: "mark_eaten", date, slot: "meal-2" });
  it("hands the mark to the phone ahead of the rest, and keeps the words of the answer", async () => {
    const out = await turn(said, [{ kind: "log_water", ml: 250 }, mark(DAY)], "u-e1"); expect(out.actions).toMatchObject([mark(DAY), { kind: "log_water" }]); expect(out.answer).toBe(said);
  });
  it("never says that it is marked when it is not", async () => {
    expect((await turn(said, [], "u-e2")).answer).not.toContain("Marked"); const late = await turn(said, [mark(NEXT)], "u-e3"); expect(late.actions).toEqual([]); expect(late.answer).toContain("has not come yet"); expect(late.answer).not.toContain("Marked Meal 2");
    const sure = await turn("Meal 2 is done. Anything else?", [mark(NEXT)], "u-e4"); expect(sure.answer).toContain("has not come yet"); expect(sure.answer).not.toContain("is done");
  });
});
