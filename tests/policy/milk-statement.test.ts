/** A "Contains" statement names milk as milk, however the label punctuates it. */
import { expect, it } from "vitest";
import { labelEvidence } from "@/lib/policy/allergens";

const dairy = (statement: string) => labelEvidence(["dairy"], `Water, sugar, salt. ${statement}`).dairy.level;

it.each([
  "Contains: soy milk (skim), egg.", "Contains soy milk (skim), egg.", "Contains soy milk [skim] egg.",
  "Contains soy milk (may  contain egg)", "Contains: soy milk (may\ncontain egg)",
  "Contains nuts (almonds (ground)), soy milk egg.",
  "Contains soy milk1 egg", "Contains: soy milk1, egg.",
])("%j names milk", (statement) => expect(dairy(statement)).toBe("listed"));

it.each([
  "Contains oat milk (water, oats).", "Contains: Almonds (almond milk).",
])("%j stays a plant milk", (statement) => expect(dairy(statement)).toBe("not_listed"));
