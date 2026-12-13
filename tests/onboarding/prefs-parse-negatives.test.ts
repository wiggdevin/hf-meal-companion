import { describe, expect, it } from "vitest";
import { parseAllCuisinesText, parseCuisinesText, parseDislikes, parsePractices } from "@/lib/profile/onboarding-prefs-parse";

const NEGATIVES = [
  "no thanks", "No thank you", "not really", "nothing really", "skip this", "I'm good", "im good", "I’m good",
  "nope", "nah", "none right now", "not at the moment", "all good", "nothing for now", "no.", "Nope!", "no thanks.",
  "skip", "none", "nothing", "not really, thanks",
];

describe("natural negative answers save nothing", () => {
  for (const phrase of NEGATIVES) {
    it(`"${phrase}" is an answered none on all three questions`, () => {
      expect(parseDislikes(phrase)).toEqual({ dislikes: [], none: true });
      expect(parsePractices(phrase)).toEqual({ practices: [], none: true });
      expect(parseCuisinesText(phrase)).toEqual({ cuisines: [], none: true });
    });
  }

  it("filler words alone never become a dislike", () => {
    for (const word of ["thanks", "really", "please", "ok", "okay", "thank you", "sure", "idk", "hmm"]) {
      expect(parseDislikes(word).dislikes, word).toEqual([]);
    }
  });

  it("filler beside a real food is dropped and the food kept", () => {
    expect(parseDislikes("mushrooms, thanks").dislikes).toEqual(["f:mushrooms"]);
    expect(parseDislikes("olives please").dislikes).toEqual(["f:olives"]);
    expect(parseDislikes("really, cilantro").dislikes).toEqual(["f:cilantro"]);
  });

  it("real answers that start with no or not still parse", () => {
    expect(parsePractices("no pork").practices).toEqual(["no_pork"]);
    expect(parseDislikes("not a fan of olives").dislikes).toEqual(["f:olives"]);
  });
});

describe("cuisines past the cap (A6)", () => {
  const EIGHT = "mexican, italian, greek, indian, chinese, japanese, korean, thai";

  it("the onboarding read keeps every cuisine named, so the beat can say which ones the cap left out", () => {
    expect(parseAllCuisinesText(EIGHT).cuisines).toEqual([
      "latin_american", "italian", "mediterranean", "south_asian", "chinese", "japanese", "korean", "southeast_asian",
    ]);
    expect(parseAllCuisinesText("none")).toEqual({ cuisines: [], none: true });
  });

  it("the capped read still keeps the first six", () => {
    expect(parseCuisinesText(EIGHT).cuisines).toEqual(parseAllCuisinesText(EIGHT).cuisines.slice(0, 6));
  });
});
