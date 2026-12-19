/** W104: diet-label ingredient parser and feature gate (stays off until Sol review). */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { dietFacetOutcome, type DietEvidence } from "@/lib/policy/diet-evidence";
import {
  DIET_LABEL_CLEARANCE_DEFAULT, dietLabelClearanceEnabled, dietLabelRulesOut, isPlantOnlyStatement,
  LABEL_CLEARABLE_FACETS, overrideDietLabelClearanceForReport, parseIngredientStatement,
} from "@/lib/policy/diet-label";
import { evWithFlags as verdict, sourceFiles } from "./_helpers";

const lbl = (ingredientsText: string) => ({ ingredientsText, ingredientsTextIsLabel: true as const });
afterEach(() => overrideDietLabelClearanceForReport(DIET_LABEL_CLEARANCE_DEFAULT));

describe("diet-label ingredient parser and gate", () => {
  it("distinguishes plant-only from unverified statements and parses nested lists", () => {
    for (const t of [
      "Black beans, water, salt.",
      "Ingredients: Prepared chickpeas, water, salt, disodium EDTA (to promote color retention).",
      "Tomatoes, tomato juice, citric acid, calcium chloride (firming agent).",
      "Enriched wheat flour (wheat flour, niacin, reduced iron, thiamine mononitrate, riboflavin, folic acid),"
        + " water, yeast, salt.",
      "Water, black beans, salt. Contains: soy.",
      "Water, black beans, salt. Produced in a facility that also processes peanuts and tree nuts.",
      "Vegetable oil (canola and/or sunflower oil), potatoes, sea salt.", "Organic cane sugar, water, salt.",
      "Oyster mushrooms, water, salt.", "Rice, water, salt and pepper.", "Water, salt, and pepper.",
      "Water, kidney beans, contains 2% or less of: salt, onion powder, garlic powder.",
      "Pinto beans, water, less than 0.5% of: salt.",
    ]) expect(isPlantOnlyStatement(t), t).toBe(true);
    for (const t of [
      "Water, vegetable glycerin, salt.", "Water, shortening (palm), salt.", "Water, corn starch and oil, salt.",
      "Sugar, water, salt.", "Rice, natural flavor, salt.", "Water, beans, mono- and diglycerides.",
      "Water, beans, lactic acid.", "Rice, beef, salt.", "Rice, water, gelatin.", "Water, beans, salt",
      "Black beans.", "Water, beans (water, salt, salt.", "Water, beans, salt. Made with love.",
      "Water, beans, salt. Contains 2% or less of: natural flavor.", "Water, beans, salt. Contains:",
      "Water, beans, salt. May contain natural flavor.", "Beans, salt. Contains: fish.",
      "Rice, salt. May contain milk.", "Rice, salt. Produced in a facility that also processes eggs.",
      "Water, beans, salt (contains one or more of the following: natural flavor).",
      "Eggplant, water, salt.", "Beef tomatoes, water, salt.", "",
    ]) expect(isPlantOnlyStatement(t), t).toBe(false);
    expect(parseIngredientStatement("Water, beans (pinto beans, water), salt (to preserve freshness).")).toEqual([
      { name: "water", parts: [] }, { name: "salt", parts: [] },
    ].flatMap((x, i) => i === 0
      ? [x, { name: "beans", parts: [{ name: "pinto beans", parts: [] }, { name: "water", parts: [] }] }]
      : [x]));
  });

  it("ships off, clears only animal facets when enabled, respects Option A/holds/alcohol, and has no app callers", () => {
    expect([...LABEL_CLEARABLE_FACETS].sort())
      .toEqual(["animal_product", "beef", "fish_seafood", "meat", "pork", "shellfish"]);
    expect(dietLabelRulesOut("alcohol", lbl("Water, beans, salt."))).toBe(false);
    expect(dietLabelRulesOut("contains_dairy", lbl("Water, beans, salt."))).toBe(false);
    expect(dietLabelRulesOut("meat", { ingredientsText: "Water, beans, salt.", ingredientsTextIsLabel: false })).toBe(false);
    expect(dietLabelRulesOut("meat", { ingredientsText: "Water, beans, salt." })).toBe(false);
    expect(dietLabelRulesOut("meat", lbl("Water, beans, salt."))).toBe(true);
    expect(DIET_LABEL_CLEARANCE_DEFAULT).toBe(false);
    expect(dietLabelClearanceEnabled()).toBe(false);
    expect(dietFacetOutcome("animal_product", { foodName: "Black beans, canned", ...lbl("Black beans, water, salt.") }))
      .toBe("unknown");
    expect(verdict("Canned black beans", ["vegan"], lbl("Black beans, water, salt."))).toBe("unverified");

    overrideDietLabelClearanceForReport(true);
    for (const f of LABEL_CLEARABLE_FACETS) {
      expect(dietFacetOutcome(f, { foodName: "Canned black beans", ...lbl("Black beans, water, salt.") })).toBe("absent");
    }
    for (const fl of ["vegan", "vegetarian"] as const) {
      expect(verdict("Canned black beans", [fl], lbl("Black beans, water, salt."))).toBe("allowed");
    }
    expect(dietFacetOutcome("meat", { foodName: "Chicken-style soup", ...lbl("Water, rice, salt.") })).toBe("present");
    expect(verdict("Gummies", ["vegetarian"], lbl("Sugar, gelatin, water."))).toBe("blocked");
    expect(verdict("Snack", ["vegan"], lbl("Rice, sugar, honey, salt."))).toBe("blocked");
    for (const t of ["Water, vegetable glycerin, salt.", "Water, shortening (palm), salt.",
      "Water, corn starch and oil, salt."]) expect(verdict("Snack", ["vegan"], lbl(t))).toBe("unverified");
    const held = {
      allergenEvidence: { fish: { level: "listed", source: "jev", labelComplete: false, held: true } },
    } as unknown as DietEvidence;
    expect(dietFacetOutcome("fish_seafood", { foodName: "Broth", ...lbl("Water, onion, salt."), ...held })).toBe("unknown");
    expect(dietFacetOutcome("alcohol", { foodName: "x", ...lbl("Water, soy sauce, salt.") })).toBe("unknown");

    expect(["app", "lib", "components"].flatMap((r) => sourceFiles(r))
      .filter((f) => readFileSync(f, "utf8").includes("overrideDietLabelClearanceForReport(")))
      .toEqual([join("lib", "policy", "diet-label.ts")]);
  });
});
