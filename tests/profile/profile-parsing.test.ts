/** Pure body-answer and onboarding-prefs keyword parser tests. */
import { describe, expect, it } from "vitest";
import { heightFromParts, parseAge, parseHeight, parseWeight } from "@/lib/profile/height-parse";
import {
  DISLIKE_FAMILIES, PRACTICE_IDS, parseCuisinesText, parseDislikes, parsePractices,
} from "@/lib/profile/onboarding-prefs-parse";
import { PREFERENCE_FLAGS } from "@/lib/profile/onboarding-state";
import { tasteDislike } from "@/lib/profile/taste";
import { tasteFamilies } from "@/lib/profile/taste-families";

describe("height, weight, and age parsing", () => {
  it("reads valid heights, weights, and ages and rejects invalid or disallowed bare inputs", () => {
    for (const [text, ft, inches, cm] of [
      ["6 foot", 6, 0, 182.9], ["6 ft", 6, 0, 182.9], ["6'", 6, 0, 182.9], ["6'0\"", 6, 0, 182.9],
      ["6′0″", 6, 0, 182.9], ["6’", 6, 0, 182.9], ["5 10", 5, 10, 177.8], ["5'10", 5, 10, 177.8],
      ["5' 10\"", 5, 10, 177.8], ["5'10''", 5, 10, 177.8], ["5ft 10in", 5, 10, 177.8], ["5 ft. 10 in.", 5, 10, 177.8],
      ["5 foot 10", 5, 10, 177.8], ["5 feet 10 inches", 5, 10, 177.8], ["5 feet and 10 inches", 5, 10, 177.8],
      ["5-10", 5, 10, 177.8], ['  5 10"  ', 5, 10, 177.8], ["70 in", 5, 10, 177.8], ['70"', 5, 10, 177.8],
      ["70 inches", 5, 10, 177.8], ["5'10.5", 5, 10.5, 179.1], ["4 11", 4, 11, 149.9], ['5\'10 1/2"', 5, 10.5, 179.1],
      ["5 10 1/2", 5, 10.5, 179.1], ["5 10.5", 5, 10.5, 179.1], ["5' 10½", 5, 10.5, 179.1], ['5\'10½"', 5, 10.5, 179.1],
      ["5 ft 10 3/4 in", 5, 10.75, 179.7], ["6", 6, 0, 182.9], ["70", 5, 10, 177.8],
    ] as const) expect(parseHeight(text)).toEqual({ ft, inches, cm });
    for (const bad of ["10 foot", "2", "10", "5 12", "5'13", "9 ft", "2 ft", "12 in", "120 in", "",
      "tall", "five ten", "5ft10cm", "178 cm", "510", "5 10 3", "-5 10", "abc 5'10"]) expect(parseHeight(bad)).toBeNull();
    expect([parseHeight("6", { allowBare: false }), parseHeight("70", { allowBare: false }),
      parseHeight("5 10", { allowBare: false }), heightFromParts("5", "10"), heightFromParts("6", ""),
      heightFromParts("10", "0"), heightFromParts("5", "12"), heightFromParts("", "10")])
      .toEqual([null, null, { ft: 5, inches: 10, cm: 177.8 }, { ft: 5, inches: 10, cm: 177.8 },
        { ft: 6, inches: 0, cm: 182.9 }, null, null, null]);

    for (const [text, lb, kg] of [["170", 170, 77.1], ["170 lb", 170, 77.1], ["170lbs", 170, 77.1],
      ["170 lbs.", 170, 77.1], ["170 pounds", 170, 77.1], ["165.5", 165.5, 75.1], ["45", 45, 20.4], ["880 lb", 880, 399.2],
    ] as const) expect(parseWeight(text)).toEqual({ lb, kg });
    for (const bad of ["", "heavy", "44", "881", "80 kg", "1700", "170 stone"]) expect(parseWeight(bad)).toBeNull();
    expect([parseWeight("170", { allowBare: false }), parseWeight("170 lb", { allowBare: false })])
      .toEqual([null, { lb: 170, kg: 77.1 }]);

    for (const [text, age] of [["70", 70], ["34", 34], ["34 years", 34], ["34 yrs", 34], ["I'm 34", 34],
      ["i am 34", 34], ["34 years old", 34], ["34-year-old", 34], ["16", 16], ["110", 110]] as const) {
      expect(parseAge(text)).toBe(age);
    }
    for (const bad of ["", "1", "12", "111", "40.5", "old", "thirty"]) expect(parseAge(bad)).toBeNull();
  });
});

describe("onboarding practice, dislike, and cuisine keyword parsing", () => {
  it("maps practices, none markers, canonical dislikes, and <= 6 cuisines", () => {
    for (const [text, ids] of [
      ["halal", ["halal"]], ["Kosher", ["kosher"]], ["I'm vegetarian", ["vegetarian"]], ["vegan", ["vegan"]],
      ["plant-based", ["vegan"]], ["pescatarian", ["pescatarian"]], ["pescetarian", ["pescatarian"]],
      ["no pork", ["no_pork"]], ["I don't eat pork or beef", ["no_pork", "no_beef"]], ["no pork, no beef", ["no_pork", "no_beef"]],
      ["halal and no beef", ["halal", "no_beef"]], ["no red meat", ["no_pork", "no_beef"]],
      ["I'm not vegetarian", []], ["used to be vegan", []], ["pizza", []], ["no shellfish, no peanuts, no eggs", []],
    ] as [string, string[]][]) expect(parsePractices(text).practices).toEqual(ids);
    expect([parsePractices("none"), parsePractices("No"), parsePractices("N/A"), parseDislikes("n/a"), parseCuisinesText("N/A")])
      .toEqual([{ practices: [], none: true }, { practices: [], none: true }, { practices: [], none: true },
        { dislikes: [], none: true }, { cuisines: [], none: true }]);
    for (const id of PRACTICE_IDS) expect(PREFERENCE_FLAGS).toContain(id);

    expect([parseDislikes("mushrooms, olives and cilantro").dislikes, parseDislikes("I hate mushroom; no tomatoes").dislikes,
      parseDislikes("Brussel sprouts / coriander").dislikes, parseDislikes("okra").dislikes,
      parseDislikes("olives, olive, 123, !!").dislikes, parseDislikes("nothing")]).toEqual([
      ["f:mushrooms", "f:olives", "f:cilantro"], ["f:mushrooms", "f:tomato"], ["f:brussels sprouts", "f:cilantro"],
      ["f:okra"], ["f:olives"], { dislikes: [], none: true },
    ]);
    const families = new Set(tasteFamilies());
    for (const f of DISLIKE_FAMILIES) expect([families.has(f), tasteDislike(`f:${f}`)]).toEqual([true, `f:${f}`]);

    expect([parseCuisinesText("Mexican, Thai and Italian").cuisines, parseCuisinesText("sushi and greek food").cuisines,
      parseCuisinesText("I like everything"), parseCuisinesText("anything"),
      parseCuisinesText("mexican, italian, greek, indian, chinese, japanese, korean, thai").cuisines.length,
      parseCuisinesText("not indian, but chinese").cuisines])
      .toEqual([["latin_american", "southeast_asian", "italian"], ["japanese", "mediterranean"],
        { cuisines: [], none: false }, { cuisines: [], none: true }, 6, ["chinese"]]);
  });
});
