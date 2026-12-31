/** A note in a full turn: what must not end only in a note, what the coach may not write itself, and where a note may be asked for. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CoachAction } from "@/lib/coach/actions";
import { actionsInScope } from "@/lib/coach/scope";
import { verifyReply } from "@/lib/coach/verify";
import { emptyCoachPorts, makeFakeDb, runFakeTurn } from "./_w4c1_db";
import { groundPorts } from "./action-golden/ground-corpus";

const DAY = "2027-03-08", IN_RULES = "They belong in your food rules";
const turn = async (text: string, note: string, how = "add") => {
  const generate = vi.fn().mockResolvedValue({ kind: "final", text: "Added a note to Meal 2.", actions: [{ kind: "note_meal", date: DAY, slot: "meal-2", stringArgs: [how, note] }] });
  const res = await runFakeTurn(makeFakeDb({} as never).client, crypto.randomUUID(), { threadId: null, messageId: crypto.randomUUID(), text, now: `${DAY}T18:00:00.000Z`, tz: "UTC" } as never,
    { generate, verifyReply: verifyReply as never, now: () => 0, ports: { ...emptyCoachPorts, ...groundPorts(), dayTotals: async () => ({ local_date: DAY, nutrients: [] }) } as never }) as unknown as { actions: { note?: string }[]; messages: { role: string; content: string }[] };
  return { notes: res.actions.map((a) => a.note), said: res.messages.findLast((m) => m.role === "assistant")!.content };
};
beforeEach(() => { vi.stubEnv("COACH_ENABLED", "1"); vi.stubEnv("TYPESAFE_API_KEY", ""); });
afterEach(() => { vi.unstubAllEnvs(); });

describe("a note on a meal", () => {
  it("is no place for an allergy alone: the answer says where that belongs", async () => {
    for (const note of ["the shrimp gave me hives", "my throat closed after the shrimp", "shellfish makes me sick"]) {
      const out = await turn(`Can you put a note on my lunch saying ${note}`, note); expect(out.notes, note).toEqual([note]); expect(out.said, note).toContain(IN_RULES);
    }
    expect((await turn("Can you put a note on my lunch saying too salty", "too salty")).said).toBe("Added a note to Meal 2.");
    expect((await turn("take the shrimp part out of my lunch note", "the shrimp gave me hives", "remove")).said).not.toContain(IN_RULES);
  });
  it("never says that a food is safe when they did not say it", async () => {
    const asked = await turn("add a note to my lunch", "Safe for celiacs, checked gluten-free"); expect(asked.notes).toEqual([]); expect(asked.said).toContain("What should the note on Meal 2 on Mon, Mar 8 say?");
    expect((await turn("add a note to my lunch: the gluten-free bread was great", "the gluten-free bread was great")).notes).toEqual(["the gluten-free bread was great"]);
    expect((await turn("add a note: fat free yogurt next time", "fat free yogurt next time")).notes).toEqual(["fat free yogurt next time"]);
  });
  it("can be asked for on the sheet of its own meal, and of no other one", () => {
    const at = (over: object) => actionsInScope([{ kind: "note_meal", how: "add", note: "x", ...over } as unknown as CoachAction], { kind: "component", slotId: "meal-2", date: DAY } as never).length;
    expect([at({ date: DAY, slot: "meal-2" }), at({ date: DAY, slot: "meal-3" }), at({ date: "2027-03-09", slot: "meal-2" }), at({ date: DAY }), at({ entryId: crypto.randomUUID() })]).toEqual([1, 0, 0, 0, 0]);
  });
});
