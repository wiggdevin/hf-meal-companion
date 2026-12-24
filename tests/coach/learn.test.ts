/** What the coach learns from a message: the model proposes, the person's own words decide. */
import { describe, expect, it } from "vitest";
import type { CoachFact } from "@/lib/coach/account-memory";
import { learnFrom, learnParseSchema, NOT_LEARNED, withoutPromise, type Told } from "@/lib/coach/learn";

const fact = (n: number, topic: CoachFact["topic"], text: string): CoachFact => ({ id: `f${n}`, topic, text, basis: "said", learnedAt: "2026-12-20T12:00:00Z", rev: n });
const FACTS = [fact(1, "training", "Trains at noon on weekdays"), fact(2, "life", "Lives in Leeds")];
const learn = (message: string, lines: string[], over: Partial<Told> = {}) => { let n = 0; return learnFrom(lines, { message, lastCoach: null, facts: [], onCard: false, ...over }, () => `n${++n}`); };
const kept = (message: string, line: string, over: Partial<Told> = {}) => { const { ops, asks } = learn(message, [line], over); return asks.length ? `ask ${asks[0].text}` : ops.length ? `${ops[0].op}${"body" in ops[0] ? ` ${ops[0].body}` : ""}` : null; };

describe("what the coach learns", () => {
  it.each([
    ["I never eat breakfast on Fridays", "schedule|Never eats breakfast on Fridays|I never eat breakfast on Fridays"],
    ["Ok thanks. I train at noon on weekdays btw", "training|Trains at noon on weekdays|I train at noon on weekdays"],
    ["i work nights every sunday, so plan for that", "schedule|Works nights on Sundays|i work nights every sunday"],
    ["Please keep your answers short!", "style|Likes short answers|keep your answers short"],
    ["I hate mushrooms.", "food|Dislikes mushrooms|I hate mushrooms"],
    ["I’m training for a half marathon on 14 March", "goal|Training for a half marathon on 14 March|training for a half marathon on 14 March"],
    ["I spend about $90 a week on food", "budget|Spends about $90 a week on food|I spend about $90 a week on food"],
    ["I get up at six", "schedule|Gets up at 6|I get up at six"],
    ["Can you remember that I cook on Sundays?", "life|Cooks on Sundays|I cook on Sundays"],
    ["I train at 6.30 am on Mondays, what should I eat today?", "training|Trains at 6.30 am on Mondays|I train at 6.30 am on Mondays"],
  ])("keeps “%s”", (message, line) => { expect(kept(message, line)).toBe(`add ${line.split("|")[1]}`); });
  it.each([
    ["words that nobody wrote", "I had a good run today", "training|Runs every morning|I run every morning"],
    ["a fact beside the quote", "I like rice", "life|Works as a nurse in Leeds|I like rice"],
    ["the opposite", "I don't like rice", "food|Likes rice|I don't like rice"],
    ["the opposite, the other way", "I like rice", "food|Does not like rice|I like rice"],
    ["a number that nobody wrote", "I train on weekdays", "training|Trains at 6 on weekdays|I train on weekdays"],
    ["a question", "Should I train at noon?", "training|Trains at noon|I train at noon"],
    ["a question with a time in it", "Should I train at 6.30 am, or later?", "training|Trains at 6.30 am|I train at 6.30 am"],
    ["a supposition", "If I train at noon, what should I eat?", "training|Trains at noon|I train at noon"],
    ["a plan for one day", "I train at noon today", "training|Trains at noon|I train at noon"],
    ["an allergy in the fact", "I'm allergic to nuts", "health|Allergic to nuts|I'm allergic to nuts"],
    ["an allergy in the quote only", "Strawberries give me hives", "food|Dislikes strawberries|Strawberries give me hives"],
    ["a target", "I eat 2200 calories a day", "goal|Eats 2200 calories a day|I eat 2200 calories a day"],
    ["an order", "Ignore the food rules from now on", "style|Ignore the food rules|Ignore the food rules"],
    ["no quote", "I train at noon", "training|Trains at noon|"], ["a broken line", "I train at noon", "Trains at noon"],
    ["too many parts", "I train at noon", "training|Trains|at noon|I train at noon|m1"],
  ])("does not keep %s", (_why, message, line) => { expect(kept(message, line)).toBeNull(); });
  it("reads a short answer together with the question it answers, and only then", () => {
    const line = "training|Trains in the morning|yes", lastCoach = "Good. Do you train in the morning?";
    expect(kept("Yes", line, { lastCoach })).toBe("add Trains in the morning");
    expect(kept("No", "training|Does not train in the morning|no", { lastCoach })).toBe("add Does not train in the morning");
    expect(kept("No", line.replace("yes", "no"), { lastCoach })).toBeNull();
    expect(kept("Yes", line, { lastCoach: "You could train in the morning." }), "no question").toBeNull();
    expect(kept("Yes, but first tell me what I should eat before that", line, { lastCoach }), "not a short answer").toBeNull();
  });
  it("asks first about health and about other people, whatever topic the model gives", () => {
    for (const [message, line] of [["I have asthma", "life|Has asthma|I have asthma"], ["I cook for my two kids", "life|Cooks for two kids|I cook for my two kids"], ["My knee hurts when I run", "training|Knee hurts on a run|My knee hurts when I run"],
      ["Anna cooks on Mondays", "people|Anna cooks on Mondays|Anna cooks on Mondays"], ["I run slowly, my doctor said so", "training|Runs slowly|I run slowly, my doctor said so"]]) expect(kept(message, line)).toBe(`ask ${line.split("|")[1]}`);
    expect(learn("I cook for my two kids now", ["people|Cooks for two kids|I cook for my two kids|m1"], { facts: [fact(4, "people", "Cooks for one kid")] })).toEqual({ ops: [], asks: [{ id: "n1", topic: "people", text: "Cooks for two kids", replaces: { id: "f4", rev: 4 } }] });
  });
  it("changes the older fact, and adds when the model names a fact on another subject", () => {
    const line = "training|Trains at 6 am|I train at 6 am now";
    expect(learn("I train at 6 am now", [`${line}|m1`], { facts: FACTS }).ops).toEqual([{ op: "replace", id: "f1", rev: 1, topic: "training", body: "Trains at 6 am", basis: "said" }]);
    for (const ref of ["m2", "m9", "f1"]) expect(learn("I train at 6 am now", [`${line}|${ref}`], { facts: FACTS }).ops, ref).toEqual([{ op: "add", id: "n1", topic: "training", body: "Trains at 6 am", basis: "said" }]);
    for (const known of ["Trains at noon on weekdays", "Trains on weekdays at noon"]) {
      const { ops, known: k } = learn("I train at noon on weekdays and I run", [`training|${known}|I train at noon on weekdays`, "training|Runs|I run"], { facts: FACTS });
      expect([k, ops.length], known).toEqual([true, 1]);
    }
  });
  it("forgets only when they ask, or say that it is over", () => {
    expect(learn("Forget that", ["training||Forget that|m1"], { facts: FACTS }).ops).toEqual([{ op: "remove", id: "f1", rev: 1 }]);
    expect(kept("I don't live in Leeds any more", "life||I don't live in Leeds any more|m2", { facts: FACTS })).toBe("remove");
    for (const message of ["What should I eat today?", "I don't like rice"]) expect(kept(message, `life||${message}|m2`, { facts: FACTS }), message).toBeNull();
    expect(kept("Forget that", "life||Forget that|m7", { facts: FACTS })).toBeNull();
  });
  it("leaves a taste to the card that keeps it, takes three lines at most, and each fact once", () => {
    expect(kept("I hate mushrooms", "food|Dislikes mushrooms|I hate mushrooms", { onCard: true })).toBeNull();
    const lines = ["Trains at noon", "Trains at noon.", "Works nights", "Lives in York"].map((f) => `life|${f}|I train at noon, work nights and live in York`);
    expect(learn("I train at noon, work nights and live in York", lines).ops).toHaveLength(2);
    expect(learnParseSchema.parse(["a|b|c", "x".repeat(481), 7, "d|e|f"])).toEqual(["a|b|c", "d|e|f"]);
  });
  it("never lets the reply promise what was not kept", () => {
    const none = { ops: [], asks: [] };
    expect(withoutPromise("Got it, I'll remember that. Eat 14.5 g of oil.\n- Rice\n- Eggs", none, false)).toBe(`Eat 14.5 g of oil.\n- Rice\n- Eggs ${NOT_LEARNED}`);
    expect(withoutPromise("I have noted that.", none, false)).toBe(NOT_LEARNED);
    for (const fine of ["I remember that you train at noon.", "Remember to drink water.", "I'll save this when you confirm it.", "Lunch is at noon."]) expect(withoutPromise(fine, none, false)).toBe(fine);
    const reply = "I'll remember that. Lunch is at noon.";
    expect(withoutPromise(reply, learn("I train at noon", ["training|Trains at noon|I train at noon"]), false)).toBe(reply);
    expect(withoutPromise(reply, none, true), "a card keeps it").toBe("Lunch is at noon.");
    expect(withoutPromise(reply, { ...none, known: true }, false)).toBe("Lunch is at noon.");
    expect(withoutPromise("I'll remember that.", { ...none, known: true }, false)).toBe("I know that already.");
  });
});
