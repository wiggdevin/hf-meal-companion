import { describe, expect, it } from "vitest";
import {
  assertVerifiedAdult,
  isVerifiedAdult,
  SocialAdultRequiredError,
} from "@/lib/social/adult";

describe("isVerifiedAdult (strict affirmative 18+ gate)", () => {
  const ON_DATE = "2026-12-12";

  it("returns true when age is 18 or older on onDate", () => {
    expect(isVerifiedAdult("2008-12-12", ON_DATE)).toBe(true); // turns 18 today
    expect(isVerifiedAdult("2008-12-11", ON_DATE)).toBe(true); // turned 18 yesterday
    expect(isVerifiedAdult("1995-04-20", ON_DATE)).toBe(true);
  });

  it("returns false for < 18 DOB including birthday tomorrow or next week", () => {
    expect(isVerifiedAdult("2008-12-13", ON_DATE)).toBe(false); // birthday tomorrow
    expect(isVerifiedAdult("2008-12-19", ON_DATE)).toBe(false); // birthday next week
    expect(isVerifiedAdult("2010-01-01", ON_DATE)).toBe(false);
    expect(isVerifiedAdult("2025-06-15", ON_DATE)).toBe(false);
  });

  it("handles leap-day birthdays accurately", () => {
    expect(isVerifiedAdult("2008-02-29", "2026-02-28")).toBe(false);
    expect(isVerifiedAdult("2008-02-29", "2026-03-01")).toBe(true);
  });

  it("returns false for missing, null, undefined, empty, or malformed DOBs", () => {
    expect(isVerifiedAdult(null, ON_DATE)).toBe(false);
    expect(isVerifiedAdult(undefined, ON_DATE)).toBe(false);
    expect(isVerifiedAdult("", ON_DATE)).toBe(false);
    expect(isVerifiedAdult("   ", ON_DATE)).toBe(false);
    expect(isVerifiedAdult("2000", ON_DATE)).toBe(false); // birthYear only
    expect(isVerifiedAdult("2000-01", ON_DATE)).toBe(false);
    expect(isVerifiedAdult("2000/01/01", ON_DATE)).toBe(false);
    expect(isVerifiedAdult("2000-1-1", ON_DATE)).toBe(false);
    expect(isVerifiedAdult("2000-01-01T00:00:00Z", ON_DATE)).toBe(false);
    expect(isVerifiedAdult(" 2000-01-01", ON_DATE)).toBe(false);
  });

  it("rejects impossible calendar dates and future dates", () => {
    expect(isVerifiedAdult("2000-02-30", ON_DATE)).toBe(false);
    expect(isVerifiedAdult("2001-02-29", ON_DATE)).toBe(false);
    expect(isVerifiedAdult("2000-04-31", ON_DATE)).toBe(false);
    expect(isVerifiedAdult("2000-13-01", ON_DATE)).toBe(false);
    expect(isVerifiedAdult("2028-01-01", ON_DATE)).toBe(false);
    expect(isVerifiedAdult("2000-01-01", "2026-02-30")).toBe(false);
  });
});

describe("assertVerifiedAdult", () => {
  it("passes silently for a verified adult", () => {
    expect(() => assertVerifiedAdult("2000-01-01", "2026-12-12")).not.toThrow();
  });

  it("throws SocialAdultRequiredError when minor, missing, or invalid", () => {
    expect(() => assertVerifiedAdult("2008-12-13", "2026-12-12")).toThrow(
      SocialAdultRequiredError,
    );
    expect(() => assertVerifiedAdult(null, "2026-12-12")).toThrow(
      SocialAdultRequiredError,
    );
    expect(() => assertVerifiedAdult("2000-02-30", "2026-12-12")).toThrow(
      SocialAdultRequiredError,
    );
    try {
      assertVerifiedAdult("2012-01-01", "2026-12-12");
    } catch (err) {
      expect(err).toBeInstanceOf(SocialAdultRequiredError);
      expect((err as SocialAdultRequiredError).code).toBe("adult_only");
      expect((err as SocialAdultRequiredError).status).toBe(403);
    }
  });
});
