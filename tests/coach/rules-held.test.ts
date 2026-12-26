/** A reply says where an allergy belongs, unless this person's food rules hold it already. */
import { describe, expect, it } from "vitest";
import { rulesHold } from "@/lib/server/coach-turn/rules-held";

const has = (...ids: string[]) => ids.map((profileId) => ({ profileId }));

describe("what the food rules hold already", () => {
  it.each([
    ["a diet of theirs", "I'm vegan. What can I have for lunch?", has("vegan"), []],
    ["an allergy from the list", "I'm allergic to eggs", [], ["egg"]],
    ["two of them", "I'm allergic to eggs and sesame", [], ["egg", "sesame"]],
    ["a nut of the family", "I can't have almonds", [], ["tree_nut"]],
    ["an allergy that is a profile", "I have a peanut allergy", has("allergy_peanut"), []],
  ])("knows %s", (_what, text, instances, allergens) => { expect(rulesHold(text, instances, allergens)).toBe(true); });
  it.each([
    ["nothing", "I'm allergic to eggs", [], []],
    ["another diet", "I'm vegan", has("celiac"), []],
    ["one of two", "I'm allergic to eggs and kiwi", [], ["egg"]],
    ["the diet beside a new allergy", "I'm vegan and allergic to kiwi", has("vegan"), []],
    ["the diet beside a new reaction", "I'm vegan and kiwi gives me hives", has("vegan"), []],
    ["one allergy beside a new one", "I have a peanut allergy and I'm allergic to kiwi", has("allergy_peanut"), []],
    ["no food by name", "I have a new allergy", [], ["egg"]],
  ])("does not take %s for the whole", (_what, text, instances, allergens) => { expect(rulesHold(text, instances, allergens)).toBe(false); });
});
