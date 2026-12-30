import { describe, expect, it } from "vitest";
import { heldLogDish, typedDish } from "@/lib/coach/held-log-step";
import { parseLogIntent, withoutLogIntent } from "@/lib/log/log-intent";

const UNCHECKED = { reasons: ["unverified"], incomplete: false };

describe("the dish the person typed", () => {
  it.each([
    ["I'm about to have some overnight oats. Could you log that?", "overnight oats"],
    ["log overnight oats", "overnight oats"],
    ["Please log my Chicken Tikka Masala for dinner", "Chicken Tikka Masala"],
    ["Can you log a bowl of ramen?", "ramen"],
    ["I just had 200 g of bibimbap, log it please", "bibimbap"],
    ["Log overnight oats, please", "overnight oats"],
    ["Log kidney beans", "kidney beans"],
  ])("%s", (said, dish) => expect(typedDish(said)).toBe(dish));

  it.each([
    "I'm about to have some overnight oats.", "Don't log the overnight oats", "Did I log overnight oats?",
    "Log yesterday's ramen", "Log eggs and toast", "Log that", "Log my weight", "Log 2 glasses of water",
    "I had ramen. Can I see my log?", "No need to log. I had oats", "I had oats on Sunday, can you log it?",
    "I ate oats last Tuesday, log it", "Log oats for dinner last Friday", "I had oats two days ago, log it",
    "Log nothing", "Log my medication", "Log my sleep", "Log my blood pressure", "Log my period",
    "Log chicken, rice and beans", "Log chicken, rice",
  ])("has none: %s", (said) => expect(typedDish(said)).toBeNull());
});

describe("the step for a held log", () => {
  it("is offered for a dish that could not be checked", () => {
    expect(heldLogDish("Log overnight oats", UNCHECKED, ["peanut"])).toBe("overnight oats");
  });
  it.each(["Log scrambled eggs", "Log peanut butter toast", "Log greek yogurt"])(
    "is offered when they avoid none of it: %s", (said) => expect(heldLogDish(said, UNCHECKED, [])).not.toBeNull());
  it.each([
    ["shellfish and a crustacean", "Log shrimp tacos", UNCHECKED, ["shellfish"]],
    ["a condition told: celiac", "I'm celiac. Log overnight oats", UNCHECKED, []],
    ["a condition told: pregnant", "I'm pregnant, log sushi", UNCHECKED, []],
    ["a condition told: diabetic", "I am diabetic. Log ramen", UNCHECKED, []],
    ["a condition told: kidney", "I have kidney disease. Log ramen", UNCHECKED, []],
    ["a condition told: breast-feeding", "I'm breast-feeding. Log ramen", UNCHECKED, []],
    ["a condition told: nursing", "I am nursing, log ramen", UNCHECKED, []],
    ["a rule that matched", "Log satay noodles", { reasons: ["rule:allergen"], incomplete: false }, []],
    ["a rule beside an unchecked food", "Log satay noodles", { reasons: ["unverified", "allergen:peanut"], incomplete: false }, []],
    ["a check that did not finish", "Log satay noodles", { reasons: ["unverified"], incomplete: true }, []],
    ["a dish that names their allergen", "Log peanut noodles", UNCHECKED, ["peanut"]],
    ["their allergen named after the dish", "Log overnight oats for breakfast with peanuts", UNCHECKED, ["peanut"]],
    ["a message that tells of a reaction", "Log the noodles, my throat is swelling", UNCHECKED, []],
    ["a message that tells of an allergy", "I'm allergic to sesame. Log ramen", UNCHECKED, []],
  ])("is not offered for %s", (_, said, held, allergens) => expect(heldLogDish(said, held, allergens)).toBeNull());
});

describe("the way to the search", () => {
  it("carries the typed name in the /log link and clears it once read", () => {
    const search = `?log=open&q=${encodeURIComponent("overnight oats")}&d=2026-01-05`;
    expect(parseLogIntent(search)).toEqual({ mode: null, slot: null, query: "overnight oats" });
    expect(withoutLogIntent(search).search).toBe("?d=2026-01-05");
    expect(parseLogIntent("?log=open")).toEqual({ mode: null, slot: null });
  });
});
