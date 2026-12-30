/** A product tag of several words counts for a group as a food's name would. */
import { expect, it } from "vitest";
import { deriveEvidence } from "@/lib/policy/allergens";

const level = (allergen: string, tag: string) =>
  deriveEvidence(allergen, { ingredientsText: "Water, sugar, salt.", labelComplete: true, tags: [tag] }).level;

it.each([
  ["dairy", "cheddar-cheese"], ["dairy", "en:cheddar-cheese"], ["dairy", "greek_yogurt"], ["dairy", "milk-chocolate"],
  ["fish", "smoked-salmon"], ["wheat", "wheat-flour"], ["egg", "free-range-eggs"], ["dairy", "lactose-free-milk"],
  ["dairy", "sugar-free-milk-chocolate"], ["tree-nut", "almond-milk"],
  ["peanut", "vegan-peanut-butter"], ["tree-nut", "vegan-cashew-cheese"], ["cashew", "vegan-cashew-cheese"],
  ["soy", "soy-milk-alternative"], ["tree-nut", "nut-milks"], ["dairy", "egg-free-milk-chocolate"],
])("%s is listed for the tag %s", (allergen, tag) => expect(level(allergen, tag)).toBe("listed"));

it.each([
  ["dairy", "cocoa-butter"], ["dairy", "en:coconut-milks"], ["dairy", "soy-milk"], ["dairy", "butternut-squash"],
  ["dairy", "butter-beans"], ["dairy", "butter-lettuce"], ["dairy", "milk-substitutes"], ["dairy", "vegan-cheese"],
  ["dairy", "plant-based-milk"], ["dairy", "dairy-free-dessert"], ["dairy", "non-dairy-creamer"], ["dairy", "no-milk"],
  ["egg", "egg-plant"], ["shellfish", "oyster-crackers"], ["shellfish", "crab-apples"], ["wheat", "buckwheat-flour"],
  ["dairy", "plant-milks"], ["dairy", "nut-milks"], ["dairy", "sunflower-butter"], ["dairy", "butter-squash"],
  ["dairy", "cream-soda"], ["dairy", "dairy-free-cheese"], ["dairy", "dairy-free-milk-chocolate"],
  ["egg", "egg-free-mayonnaise"], ["cheese", "vegan-cheese"], ["chicken", "vegan-chicken"],
])("%s is not listed for the tag %s", (allergen, tag) => expect(level(allergen, tag)).toBe("not_listed"));
