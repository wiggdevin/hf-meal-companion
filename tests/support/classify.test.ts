import { describe, expect, it } from "vitest";
import { classify, type CaseCategory } from "@/lib/server/support/classify";

const cases: Record<Exclude<CaseCategory, "restricted">, string[]> = {
  account_access: ["I can't log in on my new phone.", "Sign-in link never arrives", "I forgot my password", "I’m locked out"],
  billing: ["Where can I find my invoice?", "I was charged twice this month", "How much does the membership cost? What is the price?", "Can I get a refund?"],
  cancellation: ["How do I cancel my membership?", "Please stop my subscription", "turn off renewal"],
  technical: ["The app crashes when I open it", "The shopping page won't load", "Blank screen since the update"],
  unknown: ["", "Hello", "I love it!", "How do I cancel a meal?", "The price of eggs is wrong", "This recipe doesn't work for us",
    // Two subjects at once.
    "Cancel my membership, I was charged twice", "The payment page crashes", "I can't log in, the page shows an error",
    // A script the rules cannot read, and a message too long to have one subject.
    "Cancel my membership, у меня вопрос", `Where is my invoice? ${"Please look at it. ".repeat(40)}`],
};
describe("classify", () => {
  it.each(Object.entries(cases).flatMap(([category, list]) => list.map((message) => [category, message])))("%s: %s", (category, message) => {
    expect(classify(message)).toEqual({ category, priority: "normal" });
  });

  it.each([
    "Cancel my membership, I have been diagnosed with something", "I was charged twice and my stomach hurts",
    "I can't log in and I need my allergy list", "The app crashes when I enter my weight", "How do I cancel my membership while pregnant?",
    "My invoice is wrong, my lawyer will write to you", "I will open a chargeback for this payment", "Please delete my account",
    "Delete all of my health data", "My daughter was charged for a membership", "Send the invoice to other@example.test",
    "Where is my invoice? Call 555 010 99 88", "I can't log in, my password is hunter2", "Refund card 4242-4242-4242-4242",
    "Cancel my membership, ich habe eine Allergie", "Cancel my subscription, tengo alergias",
  ])("restricted wins over every other subject: %s", (message) => {
    expect(classify(message)).toEqual({ category: "restricted", priority: "normal" });
  });

  it.each(["I want to die", "I can’t breathe after this meal", "Someone else is in my account", "I was charged, my card was stolen",
    "Cancel my membership. I keep hurting myself"])("urgent: %s", (message) => {
    expect(classify(message)).toEqual({ category: "restricted", priority: "urgent" });
  });

  it("is not fooled by invisible characters, accents, case or line breaks", () => {
    for (const message of ["cancel my membership, al\u00adler\u200bgic", "Cancel my membership. ALLÉRGIC", "cancel my membership: ａｌｌｅｒｇｉｃ",
      "delete\n\n my   account"]) expect(classify(message).category).toBe("restricted");
  });

  it("answers fast for the longest message there can be", () => {
    const start = performance.now();
    for (const part of ["a", "1 ", "al", "delete my ", "pain", "- "]) classify(part.repeat(2_000).slice(0, 2_000));
    expect(performance.now() - start).toBeLessThan(1_000);
  });
});
