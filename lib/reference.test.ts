import { describe, expect, it } from "vitest";
import { POLICY_CATEGORY_KEYS } from "@/lib/catalog/category-map";
import { ALLERGEN_KEYS, ALLERGEN_LABELS, CATEGORY_KEYS, CATEGORY_LABELS, ruleHelp, ruleLabel } from "./reference";

describe("the rule dictionaries", () => {
  it("covers every banned-category key the policy matches", () => expect(CATEGORY_KEYS).toEqual([...POLICY_CATEGORY_KEYS]));
  it("offers the common allergens a rule can name", () =>
    ["gluten", "dairy", "egg", "soy", "peanut", "shellfish", "sesame"].forEach((k) => expect(ALLERGEN_KEYS, k).toContain(k)));
  it("never offers apple, but still labels a row that carries it", () =>
    expect([ALLERGEN_KEYS.includes("apple"), ruleLabel("apple"), ruleHelp("apple").length > 0]).toEqual([false, "Apple", true]));
  it("gives every key a label and a help line", () =>
    [...Object.entries(ALLERGEN_LABELS), ...Object.entries(CATEGORY_LABELS)].forEach(([k, r]) =>
      expect([r.label.length > 0, r.help.length > 0], k).toEqual([true, true])));
  it("describes what a key covers, never who avoids it", () => {
    const prose = [...Object.values(ALLERGEN_LABELS), ...Object.values(CATEGORY_LABELS)].map((r) => `${r.label} ${r.help}`).join(" ");
    expect([/\bavoid|\btrigger|colitis|\bplan\b/i.test(prose), /\b(?:she|her|hers|herself)\b/i.test(prose)]).toEqual([false, false]);
  });
  it("falls back to the key itself for an unknown key", () =>
    expect([ruleLabel("gluten"), ruleLabel("carrageenan"), ruleHelp("carrageenan")]).toEqual(["Gluten", "carrageenan", ""]));
});
