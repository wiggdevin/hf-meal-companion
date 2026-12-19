import { describe, expect, it } from "vitest";
import { assertVerifiedAdult, isVerifiedAdult, SocialAdultRequiredError } from "@/lib/social/adult";

const ON_DATE = "2026-12-12";

describe("isVerifiedAdult (strict affirmative 18+ gate)", () => {
  it.each([
    ["2008-12-12", ON_DATE, true], ["2008-12-11", ON_DATE, true], ["1995-04-20", ON_DATE, true],
    ["2008-12-13", ON_DATE, false], ["2008-12-19", ON_DATE, false], ["2010-01-01", ON_DATE, false], ["2025-06-15", ON_DATE, false],
    ["2008-02-29", "2026-02-28", false], ["2008-02-29", "2026-03-01", true],
    [null, ON_DATE, false], [undefined, ON_DATE, false], ["", ON_DATE, false], ["   ", ON_DATE, false],
    ["2000", ON_DATE, false], ["2000-01", ON_DATE, false], ["2000/01/01", ON_DATE, false],
    ["2000-1-1", ON_DATE, false], ["2000-01-01T00:00:00Z", ON_DATE, false], [" 2000-01-01", ON_DATE, false],
    ["2000-02-30", ON_DATE, false], ["2001-02-29", ON_DATE, false], ["2000-04-31", ON_DATE, false],
    ["2000-13-01", ON_DATE, false], ["2028-01-01", ON_DATE, false], ["2000-01-01", "2026-02-30", false],
  ])("(%s, %s) -> %s", (dob, onDate, expected) => {
    expect(isVerifiedAdult(dob, onDate)).toBe(expected);
  });
});

describe("assertVerifiedAdult", () => {
  it("passes silently for a verified adult", () => {
    expect(() => assertVerifiedAdult("2000-01-01", ON_DATE)).not.toThrow();
  });

  it.each(["2008-12-13", null, "2000-02-30"])("throws SocialAdultRequiredError for %s", (dob) => {
    expect(() => assertVerifiedAdult(dob, ON_DATE)).toThrow(SocialAdultRequiredError);
  });

  it("sets adult_only code and 403 status", () => {
    expect(() => assertVerifiedAdult("2012-01-01", ON_DATE)).toThrow(
      expect.objectContaining({ code: "adult_only", status: 403 }),
    );
  });
});
