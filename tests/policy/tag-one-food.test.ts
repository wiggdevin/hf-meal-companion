/** A product tag that names one food counts for that food's allergen group. */
import { expect, it } from "vitest";
import { deriveEvidence } from "@/lib/policy/allergens";

const level = (allergen: string, tag: string) =>
  deriveEvidence(allergen, { ingredientsText: "Water, sugar, salt.", labelComplete: true, tags: [tag] }).level;

it.each([
  ["crustacean", "shrimp"], ["fish", "salmon"], ["tree-nut", "almond"], ["tree-nut", "cashew"], ["dairy", "cheddar"],
  ["dairy", "en:cheddar"], ["tree-nut", "en:nuts"], ["tree-nut", "nuts"], ["dairy", "milk"],
])("%s is listed for the tag %s", (allergen, tag) => expect(level(allergen, tag)).toBe("listed"));

it.each([
  ["dairy", "soy-milk"], ["dairy", "en:coconut-milk"], ["dairy", "peanut-butter"], ["gluten", "gluten-free"],
  ["egg", "en:egg-free"], ["crustacean", "molluscan-shellfish"], ["tree-nut", "coconut"],
])("%s is not listed for the tag %s", (allergen, tag) => expect(level(allergen, tag)).toBe("not_listed"));
