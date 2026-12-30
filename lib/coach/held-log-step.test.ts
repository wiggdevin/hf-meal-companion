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
  ])("%s", (said, dish) => expect(typedDish(said)).toBe(dish));

  it.each([
    "I'm about to have some overnight oats.", "Don't log the overnight oats", "Did I log overnight oats?",
    "Log yesterday's ramen", "Log eggs and toast", "Log that", "Log my weight", "Log 2 glasses of water",
  ])("has none: %s", (said) => expect(typedDish(said)).toBeNull());
});

describe("the step for a held log", () => {
  it("is offered for a dish that could not be checked", () => {
    expect(heldLogDish("Log overnight oats", UNCHECKED, ["peanut"])).toBe("overnight oats");
  });
  it.each([
    ["a rule that matched", "Log satay noodles", { reasons: ["rule:allergen"], incomplete: false }, []],
    ["a rule beside an unchecked food", "Log satay noodles", { reasons: ["unverified", "allergen:peanut"], incomplete: false }, []],
    ["a check that did not finish", "Log satay noodles", { reasons: ["unverified"], incomplete: true }, []],
    ["a dish that names their allergen", "Log peanut noodles", UNCHECKED, ["peanut"]],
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
