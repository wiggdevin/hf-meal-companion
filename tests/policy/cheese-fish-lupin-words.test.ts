/** Cheeses, fish and the two spellings of lupin that the allergen words missed. */
import { expect, it } from "vitest";
import { deriveEvidence, textNames } from "@/lib/policy/allergens";
import { coveredNames } from "@/lib/policy/rule-names";

const CHEESES = ["provolone", "camembert", "gruyere", "gruyère", "emmental", "pecorino", "gorgonzola", "asiago", "havarti", "manchego", "muenster", "halloumi"];

it.each(CHEESES)("%s is dairy and a cheese", (cheese) => {
  expect(textNames("dairy", `Sliced ${cheese}`)).toBe(true);
  expect(coveredNames("cheese")).toContain(cheese);
});
it.each(["hake", "monkfish", "pollack", "mahi"])("%s is fish", (fish) => expect(textNames("fish", `Grilled ${fish}`)).toBe(true));
it.each([["lupine", "Lupin flour"], ["lupin", "Wheat, lupine, salt."], ["lupine", "lupins"]])("%s names %j", (rule, text) => {
  expect(textNames(rule, text)).toBe(true);
});
it.each(["lupin", "en:lupin"])("a %s tag lists lupine", (tag) => {
  expect(deriveEvidence("lupine", { ingredientsText: null, labelComplete: false, tags: [tag] }).level).toBe("listed");
});
