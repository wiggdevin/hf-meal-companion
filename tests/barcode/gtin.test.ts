import { describe, expect, it } from "vitest";
import { gtinCheckDigit, isGtin, normalizeGtin, providerCode } from "@/lib/barcode/gtin";
import { mod10CheckDigit } from "@/lib/search/gtin";

describe("gtin helpers", () => {
  it.each([
    ["96385074", "00000096385074"], ["036000291452", "00036000291452"], ["4006381333931", "04006381333931"],
    ["10036000291459", "10036000291459"], ["0036000291452", "00036000291452"],
    ["4006381333932", null], ["12345", null], ["123456789012345", null], ["00000000", null],
  ])("normalizeGtin(%s) -> %s", (raw, expected) => expect(normalizeGtin(raw)).toBe(expected));

  it("checks digits, delegates mod-10, validates isGtin, and trims providerCode padding", () => {
    for (const [body, d] of [["0400638133393", 1], ["0003600029145", 2]] as const) {
      expect([gtinCheckDigit(body), gtinCheckDigit(body)]).toEqual([d, mod10CheckDigit(body)]);
    }
    expect(() => gtinCheckDigit("123")).toThrow(RangeError);
    expect(() => gtinCheckDigit("040063813339x")).toThrow(RangeError);
    expect([isGtin("4006381333931"), isGtin("4006381333932"), isGtin("hello")]).toEqual([true, false, false]);
    expect(["04006381333931", "00036000291452", "00000096385074", "10036000291459"].map(providerCode))
      .toEqual(["4006381333931", "0036000291452", "0000096385074", "10036000291459"]);
  });
});
