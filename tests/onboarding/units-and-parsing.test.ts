// Onboarding units (v2 P0), exact weight seed (2026-10-07 QA), and natural negative parsing.
import { describe, expect, it } from "vitest";
import {
  ageFromBirthYear, birthYearFromAge, cmFromHeightFields, displayHeight, displayWeight,
  heightFields, kgFromWeightField, onboardingUnitsFor, parseHeightInput, parseWeightInput, weightFieldValue,
} from "@/lib/onboarding/units";
import { createOnboardingState, onboardingReducer, parsedWeightKg, weightLbFor } from "@/lib/profile/onboarding-state";
import {
  parseAllCuisinesText, parseCuisinesText, parseDislikes, parsePractices,
} from "@/lib/profile/onboarding-prefs-parse";
import { defaultStore } from "@/lib/store";

describe("onboarding units and weight seed", () => {
  it("defaults to ft/in and lb, round-trips QA answers, rejects nonsense, and preserves exact weight seed", () => {
    expect([onboardingUnitsFor(null), onboardingUnitsFor({ heightUnit: "cm", weightUnit: "kg" })]).toEqual([
      { height: "ft_in", weight: "lb" }, { height: "cm", weight: "kg" },
    ]);
    expect([
      heightFields(165), displayHeight(165, "ft_in"), displayWeight(68, "lb"), weightFieldValue(68, "lb"),
      cmFromHeightFields(5, 5), kgFromWeightField("150", "lb"), kgFromWeightField("68", "kg"),
    ]).toEqual([{ ft: 5, in: 5 }, "5 ft 5 in", "150 lb", "149.9", 165.1, 68.039, 68]);
    expect([
      parseHeightInput("165", "cm"), parseHeightInput("165", "ft_in"), parseHeightInput("9'2", "ft_in"),
      parseWeightInput("150", "lb"), parseWeightInput("68 kg", "lb"), parseWeightInput("150 lbs", "kg"),
      parseWeightInput("5", "lb"), parseWeightInput("heavy", "lb"),
    ]).toEqual([165, null, null, 68.039, 68, 68.039, null, null]);
    const now = new Date("2026-10-07T12:00:00Z");
    expect([birthYearFromAge(25, now), ageFromBirthYear(2001, now), birthYearFromAge(7, now)]).toEqual([2001, 25, null]);

    const base = { ...defaultStore().settings, weightKg: 68, weightUnit: "lb" as const };
    let state = createOnboardingState(base, 5);
    expect([state.weight, parsedWeightKg(state)]).toEqual(["149.9", 68]);
    expect(weightLbFor(state)! / 2.2046226218).toBeCloseTo(68, 6);
    state = onboardingReducer(state, { type: "set_weight_unit", value: "kg" });
    expect(state.weight).toBe("68");
    state = onboardingReducer(state, { type: "set_weight_unit", value: "lb" });
    expect([state.weight, parsedWeightKg(state)]).toEqual(["149.9", 68]);
    expect(parsedWeightKg(onboardingReducer(createOnboardingState(base, 5), { type: "edit_weight", value: "150" })))
      .toBe(68.039);
  });

  it.each([
    ["5'5\"", 165.1], ["5’5", 165.1], ["5 ft 5", 165.1], ["5 feet 5 inches", 165.1],
    ["65 in", 165.1], ["5", 152.4], ["165 cm", 165], ["1.65 m", 165],
  ])("reads typed height %s", (text, cm) => { expect(parseHeightInput(text, "ft_in")).toBe(cm); });
});

describe("natural negative answers and cuisines past the cap", () => {
  it.each([
    "no thanks", "No thank you", "not really", "nothing really", "skip this", "I'm good", "im good", "I’m good",
    "nope", "nah", "none right now", "not at the moment", "all good", "nothing for now", "no.", "Nope!", "no thanks.",
    "skip", "none", "nothing", "not really, thanks",
  ])("%j is an answered none on all three questions", (phrase) => {
    expect([parseDislikes(phrase), parsePractices(phrase), parseCuisinesText(phrase)]).toEqual([
      { dislikes: [], none: true }, { practices: [], none: true }, { cuisines: [], none: true },
    ]);
  });

  it("drops filler words, keeps negative-prefixed answers, and caps cuisines at 6 unless uncapped", () => {
    for (const w of ["thanks", "really", "please", "ok", "okay", "thank you", "sure", "idk", "hmm"]) {
      expect(parseDislikes(w).dislikes, w).toEqual([]);
    }
    expect([
      parseDislikes("mushrooms, thanks").dislikes, parseDislikes("olives please").dislikes,
      parseDislikes("really, cilantro").dislikes, parsePractices("no pork").practices,
      parseDislikes("not a fan of olives").dislikes,
    ]).toEqual([["f:mushrooms"], ["f:olives"], ["f:cilantro"], ["no_pork"], ["f:olives"]]);
    const eight = "mexican, italian, greek, indian, chinese, japanese, korean, thai";
    expect(parseAllCuisinesText(eight).cuisines).toEqual([
      "latin_american", "italian", "mediterranean", "south_asian", "chinese", "japanese", "korean", "southeast_asian",
    ]);
    expect(parseAllCuisinesText("none")).toEqual({ cuisines: [], none: true });
    expect(parseCuisinesText(eight).cuisines).toEqual(parseAllCuisinesText(eight).cuisines.slice(0, 6));
  });
});

describe("typed lists keep every item and never save the opposite", () => {
  it.each([
    ["I love mushrooms", []],
    ["no mushrooms but I like olives", ["f:mushrooms"]],
    ["I hate olives and love mushrooms", ["f:olives"]],
    ["I like everything except olives", ["f:olives"]],
    ["mushrooms are fine. no celery", ["f:celery"]],
    ["I love tofu, no beets", ["f:beets"]],
    ["mushrooms olives", ["f:mushrooms", "f:olives"]],
    ["blue cheese brussel sprouts", ["f:blue cheese", "f:brussels sprouts"]],
    ["I don't like mushrooms but I do like olives", ["f:mushrooms"]],
    ["nothing with celery", ["f:celery"]],
    ["I like my food without onion", ["f:onion"]],
  ])("foods to skip: %s", (text, dislikes) => { expect(parseDislikes(text).dislikes).toEqual(dislikes); });

  // A liked food beside a skipped one must not take the skipped one with it.
  it.each([
    ["I love mushrooms, can't stand olives", ["f:olives"]],
    ["I like tofu and really hate beets", ["f:beets"]],
    ["I love rice and do not like peas", ["f:peas"]],
    ["I love rice, never olives", ["f:olives"]],
    ["love pasta & hate olives", ["f:olives"]],
    ["I hate olives, everything else is fine", ["f:olives"]],
    ["I can't stand cilantro and the rest is ok", ["f:cilantro"]],
    ["I hate celery. I love rice, can't stand olives", ["f:celery", "f:olives"]],
    ["I like to leave out onions", ["f:i like to leave out onions"]],
  ])("keeps what is skipped: %s", (text, dislikes) => { expect(parseDislikes(text).dislikes).toEqual(dislikes); });

  it.each(["I hate everything except olives", "I hate everything but olives"])("never skips the excepted food: %s", (text) => {
    expect(parseDislikes(text).dislikes).not.toContain("f:olives");
  });

  it.each([
    ["nothing with pork or beef", ["no_pork", "no_beef"]],
    ["no beef or pork", ["no_pork", "no_beef"]],
    ["without pork", ["no_pork"]],
    ["no chicken or beef", ["no_beef"]],
    ["I avoid pork and beef", ["no_pork", "no_beef"]],
    ["no nuts, beef is fine", []],
  ])("food rules: %s", (text, practices) => { expect(parsePractices(text).practices).toEqual(practices); });
});

describe("a sentence, a comma or an exception does not turn a food into a skipped one", () => {
  it.each([
    ["No pork. Beef works for me.", ["no_pork"]],
    ["Without pork. Beef tastes great.", ["no_pork"]],
    ["no pork, beef works for me", ["no_pork"]],
    ["nothing with chicken, turkey, or beef", ["no_beef"]],
    ["no pork, beef, and lamb", ["no_pork", "no_beef"]],
  ])("food rules: %s", (text, practices) => { expect(parsePractices(text).practices).toEqual(practices); });

  it.each(["I hate fish except sardines", "no fish but sardines", "I don't eat fish except sardines"])(
    "never skips the excepted food: %s", (text) => {
      expect(parseDislikes(text).dislikes).not.toContain("f:sardines");
    });

  it.each(["mushrooms, olives are fine", "no mushrooms, olives are fine"])("keeps a food listed before a fine one: %s", (text) => {
    expect(parseDislikes(text).dislikes).toContain("f:mushrooms");
  });

  it.each([
    ["I hate fish but sardines are ok", ["f:fish"]],
    ["no celery, but olives are fine", ["f:celery"]],
    ["I love rice but hate beets", ["f:beets"]],
    ["olives and mushrooms are fine", []],
    ["everything is fine except olives", ["f:olives"]],
    ["all good except olives", ["f:olives"]],
    ["I love all veg except olives", ["f:olives"]],
  ])("foods to skip: %s", (text, dislikes) => { expect(parseDislikes(text).dislikes).toEqual(dislikes); });
});
