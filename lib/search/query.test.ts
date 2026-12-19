import { describe, expect, it } from "vitest";
import { toGtin14 } from "./gtin";
import { classifyQuery, FOOD_DISCOVERY_MAX_TERMS, foodDiscoveryTerms, normalizeBrand, parseQuery, PREP_STATES } from "./query";

describe("query parsing, discovery and GTIN", () => {
  it.each<[string, string, string | null, string | null]>([
    ["olive oil brand:Kirkland", "olive oil", "Kirkland", null],
    ['rolled oats brand:"Bob\'s Red Mill"', "rolled oats", "Bob's Red Mill", null],
    ['"Rao\'s" marinara sauce', "marinara sauce", "Rao's", null],
    ["chicken thigh roasted", "chicken thigh", null, "roasted"],
    ["raw or cooked spinach", "or cooked spinach", null, "raw"],
    ["brand:Kirkland", "brand:Kirkland", "Kirkland", null],
    ["  sweet   potato  ", "sweet potato", null, null],
    ["ahi tuna", "ahi tuna", null, null],
  ])("parseQuery %j", (input, raw, brand, prep) => {
    expect(parseQuery(input)).toEqual({ raw, brand, prep });
    if (input === "chicken thigh roasted") {
      expect(parseQuery("Boiled white potato")).toEqual({ raw: "white potato", brand: null, prep: "boiled" });
    }
    if (input === "brand:Kirkland") expect(parseQuery("roasted")).toEqual({ raw: "roasted", brand: null, prep: "roasted" });
  });
  it.each<[string, () => void]>([
    ["never proposes 'unknown' prep", () =>
      expect([PREP_STATES.includes("unknown"), parseQuery("unknown food").prep]).toEqual([true, null])],
    ["bounds discovery terms; empty for blank", () =>
      expect([foodDiscoveryTerms("simple sugars").length <= FOOD_DISCOVERY_MAX_TERMS,
        foodDiscoveryTerms("simple sugars")[0], foodDiscoveryTerms("   ")]).toEqual([true, "simple sugars", []])],
  ])("%s", (_, check) => check());
  it.each([["  Café   MÜLLER ", "cafe muller"], ["kirkland", "kirkland"]])(
    "normalizeBrand %j", (input, exp) => expect(normalizeBrand(input)).toBe(exp));
  it.each<[string, "branded" | "generic"]>([
    ["olive oil brand:Kirkland", "branded"], ["Kirkland Signature olive oil", "branded"],
    ["chicken breast", "generic"], ["Chicken Breast", "generic"], ["RXBAR chocolate", "generic"],
  ])("classifyQuery %j -> %s", (q, cls) => expect(classifyQuery(parseQuery(q))).toBe(cls));
  it.each<[string, string[]]>([
    ["  Chicken   Breast ", ["chicken breast"]], ["brocoli", ["brocoli"]],
    ["Onion and garlic", ["onion and garlic", "onion", "garlic", "leek", "shallot"]],
    ["beans", ["beans", "lentils", "chickpeas", "split peas"]], ["italian", ["italian"]],
  ])("foodDiscoveryTerms %j", (input, exp) => {
    expect(foodDiscoveryTerms(input)).toEqual(exp);
    if (input === "brocoli") expect(foodDiscoveryTerms("Potatoe")).toEqual(["potatoe"]);
    if (input === "Onion and garlic") {
      expect([foodDiscoveryTerms("leafy greens"), foodDiscoveryTerms("Raw cruciferous vegetables")]).toEqual([
        ["leafy greens", "salad greens", "spinach", "rocket"],
        ["raw cruciferous vegetables", "broccoli", "cauliflower", "cabbage", "kale", "brussels sprouts"],
      ]);
    }
  });
  it.each<[string, string, string | null]>([
    ["EAN-13", "4006381333931", "04006381333931"], ["UPC-A", "036000291452", "00036000291452"],
    ["EAN-8", "96385074", "00000096385074"], ["already-14", "00036000291452", "00036000291452"],
    ["spaces/hyphens", " 0-36000 29145 2 ", "00036000291452"], ["bad check", "036000291453", null],
    ["bad length", "12345", null], ["all-zero", "00000000", null],
  ])("toGtin14: %s", (label, code, exp) => {
    expect(toGtin14(code)).toBe(exp);
    if (label === "bad check") expect(toGtin14("4006381333930")).toBeNull();
    if (label === "bad length") expect([toGtin14("123456789012345"), toGtin14("")]).toEqual([null, null]);
  });
});
