/** W101/W2a: shared held-allergen wording, unknown-allergen fragment, and heldAllergenKeys. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { HELD_ALLERGEN_TEXT } from "@/lib/policy/allergen-holds";
import { heldAllergenKeys, heldAllergenLine, unknownAllergenFragment } from "@/lib/policy/held-allergens";
import { sourceFiles } from "./_helpers";

describe("held allergen wording and keys", () => {
  it("formats held lines/fragments, centralizes copy outside onboarding, and extracts held keys", () => {
    expect(HELD_ALLERGEN_TEXT).toBe("Not verified. Evidence under review");
    expect(heldAllergenLine("Peanut")).toBe("Peanut: Not verified. Evidence under review");
    const held = { allergen: "peanut", outcome: "unknown" as const, text: HELD_ALLERGEN_TEXT };
    const open = { allergen: "sesame", outcome: "unknown" as const, text: "Check the label" };
    expect(unknownAllergenFragment([held])).toBe("needs review. Peanut: Not verified. Evidence under review.");
    expect(unknownAllergenFragment([open, held]))
      .toBe("cannot be checked for sesame. Peanut: Not verified. Evidence under review.");
    expect(unknownAllergenFragment([open])).toBe("cannot be checked for sesame.");
    expect(unknownAllergenFragment([{ ...held, outcome: "present" as const }])).toBeNull();

    const ui = [...sourceFiles("components"), ...sourceFiles("app")];
    expect(ui.filter((f) => /Evidence under review/i.test(readFileSync(f, "utf8")))).toEqual([]);
    expect(ui.filter((f) => /heldAllergenLine|HELD_ALLERGEN_TEXT/.test(readFileSync(f, "utf8"))).sort())
      .toEqual(["components/FoodSheet.tsx", "components/coach/editors/AllergenFindingLines.tsx"]);
    expect([...sourceFiles("lib"), ...ui].filter((f) => f !== join("lib", "policy", "held-allergens.ts")
      && /cannot be checked for \$\{/.test(readFileSync(f, "utf8")))).toEqual([]);
    expect(sourceFiles("lib").filter((f) => /unknownAllergenFragment\(/.test(readFileSync(f, "utf8"))).sort())
      .toEqual(["lib/coach/suggest-verdict.ts", "lib/policy/held-allergens.ts", "lib/shopping/rule-marks.ts"]);
    expect(sourceFiles("components/Onboarding").filter((f) =>
      /AllergenFinding|allergenFinding|heldAllergen|ruleMark|\.allergens\b/.test(readFileSync(f, "utf8")))).toEqual([]);

    expect(heldAllergenKeys({
      soy: { level: "listed", labelComplete: false, held: true }, dairy: { level: "listed", labelComplete: true },
      egg: { level: "not_listed", labelComplete: true }, peanut: { level: "listed", labelComplete: false, held: true },
    })).toEqual(["peanut", "soy"]);
    expect(heldAllergenKeys({})).toEqual([]);
    expect(heldAllergenKeys({ dairy: { level: "no_evidence", labelComplete: false } })).toEqual([]);
  });
});
