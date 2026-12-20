import { describe, expect, it } from "vitest";
import { chipPrompt, eatenStatement, exampleAt, fitLabel, fitToday, hubSearchFor, portionQuestion,
  portionToLog, remainingLine, remainingMacros } from "@/lib/recipes-hub/hub";

const room = { kcal: 500, protein: 1, carbs: 60, fat: 20 };
describe("recipe widget rules", () => {
  it.each([["I had two slices of the lasagna", "two slices of the lasagna"], ["i just ate a banana.", "a banana"],
    ["log a coffee", "a coffee"], ["How much lasagna can I have?", null], ["I had a long day, any hearty soup?", null],
    ["I really want steak", null]])("eatenStatement(%j) -> %j", (text, out) => expect(eatenStatement(text)).toBe(out));
  it("distinguishes portion questions, portions to log, chips, and examples", () => {
    expect(chipPrompt("High protein")).toMatch(/fit my remaining macros\. Prioritize protein/);
    expect([portionQuestion("a friend is cooking lasagna, how much can I eat?"), portionQuestion("How many slices of pizza?"),
      portionQuestion("I feel like Italian, is there anything I can have without going over?"),
      portionToLog([{ foodRefId: "f", name: "lasagna", grams: 350, reason: null, verdict: "allowed" }]),
      portionToLog([{ foodRefId: null, name: "lasagna", grams: null, reason: null, verdict: "unverified" }]),
      portionToLog([{ foodRefId: "f", name: "peanut", grams: 30, reason: "allergen", verdict: "blocked" }]),
      hubSearchFor({ chip: "Under 30 min" }), hubSearchFor({ wish: "  hearty soup " }), hubSearchFor({ chip: "Suggest a recipe" }),
      hubSearchFor({ chip: "High protein" }), hubSearchFor({ chip: "Comfort food" }), hubSearchFor({ chip: "Use what I have" }),
      exampleAt(0), exampleAt(5)]).toEqual([
      true, true, false, "350 g lasagna", null, null,
      { query: "", maxMinutes: 30, limit: 3 }, { query: "hearty soup", limit: 3 }, { query: "", limit: 3 },
      null, null, null, "I feel like Italian…", "Something hearty, it’s cold",
    ]);
  });
  it("sizes remaining macros and fit labels, never pairing kcal with excess protein", () => {
    expect([remainingMacros({ targets: { kcal: 2000, protein: 150, carbs: 200, fat: 60 },
      consumed: { kcal: 2100, protein: 100, carbs: 150, fat: 40 } }),
    remainingMacros({ targets: null, consumed: { kcal: 0, protein: 0, carbs: 0, fat: 0 } }),
    remainingLine({ kcal: 222, protein: 73.1, carbs: 0, fat: 0 }), // 222/4=55.5 -> floored to 55
    remainingLine({ kcal: 900, protein: 40, carbs: 80, fat: 20 }),
    fitLabel(fitToday({ kcal: 400, protein: 30, carbs: 40, fat: 12 }, room)),
    fitLabel(fitToday({ kcal: 800, protein: 30, carbs: 40, fat: 12 }, room)),
    fitLabel(fitToday({ kcal: null, protein: 30 }, room)),
    fitLabel(fitToday({ kcal: 400, protein: 30, carbs: 40, fat: 12 }, null))]).toEqual([
      { kcal: 0, protein: 50, carbs: 50, fat: 20 }, null,
      "About 222 kcal · 55 g protein left today", "About 900 kcal · 40 g protein left today",
      "Fits today", "~300 kcal over", null, null]);
    for (const kcal of [1, 2, 3, 4, 5, 6, 7, 198, 221, 222, 223, 500, 501, 502])
      expect(Number(remainingLine({ kcal, protein: 9999, carbs: 0, fat: 0 }).match(/· (\d+) g/)?.[1]) * 4)
        .toBeLessThanOrEqual(kcal);
  });
  it("checks fat, carbs, kcal, and unknown macros in fitToday", () => {
    expect([fitToday({ kcal: 450, protein: 10, carbs: 5, fat: 45 }, room),
      fitLabel(fitToday({ kcal: 450, protein: 10, carbs: 5, fat: 45 }, room)),
      fitLabel(fitToday({ kcal: 450, protein: 10, carbs: 100, fat: 2 }, room)),
      fitLabel(fitToday({ kcal: 900, protein: 10, carbs: 100, fat: 45 }, room)),
      fitToday({ kcal: 400, protein: 30, carbs: null, fat: 10 }, room),
      fitToday({ kcal: 400, protein: null, carbs: 40, fat: 10 }, room),
      fitToday({ kcal: 800, protein: null, carbs: 40, fat: 10 }, room),
      fitToday({ kcal: 400, protein: 30, carbs: null, fat: 30 }, room)]).toEqual([
      { kind: "over", by: 25, macro: "fat" }, "~25 g fat over", "~40 g carbs over", "~400 kcal over",
      { kind: "unknown" }, { kind: "unknown" }, { kind: "over", by: 300, macro: "kcal" }, { kind: "over", by: 10, macro: "fat" }]);
  });
});
