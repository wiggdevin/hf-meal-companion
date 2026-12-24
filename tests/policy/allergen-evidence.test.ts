import { describe, expect, it } from "vitest";
import {
  allergenFinding as af, allergenKey, allergenRule, CROSS_CONTACT_NOTE, deriveEvidence as de,
  evidenceFromInputs, labelEvidence, labelFindings, looksLikeCompleteList as complete, mergeEvidence,
  mergeStoredEvidence, namedAllergenHints, textNames, withCrustaceanAllowance,
} from "@/lib/policy/allergens";
import { capLookupEvidence } from "@/lib/policy/lookup-evidence";
import { evaluatePolicy, loadProfile } from "@/lib/policy/constraints";
import { COMPLETE_LABEL as CL, policyEv } from "./_helpers";

const NL = { level: "not_listed" as const, labelComplete: true };
const LI = { level: "listed" as const, labelComplete: true };
const LIF = { level: "listed" as const, labelComplete: false };
const NE = { level: "no_evidence" as const, labelComplete: false };

describe("deriveEvidence & merge", () => {
  it("derives listed, not_listed, no_evidence and merges upward", () => {
    for (const [k, input, exp] of [
      ["dairy", { ingredientsText: "Oats, whey powder, salt", labelComplete: true }, LI],
      ["tree-nut", { ingredientsText: "Almonds, honey", labelComplete: false }, LIF],
      ["dairy", { ingredientsText: CL, labelComplete: true }, NL],
      ["dairy", { ingredientsText: CL, labelComplete: false }, NE],
      ["dairy", { ingredientsText: null, labelComplete: true, tags: [] }, NE],
      ["gluten", { ingredientsText: null, labelComplete: false, tags: ["gluten"] }, LIF],
      ["crustacean", { ingredientsText: "Water, clam, salt", labelComplete: true }, NL],
      ["shellfish", { ingredientsText: "Water, clam, salt", labelComplete: true }, LI],
    ] as const) expect(de(k, input)).toEqual(exp);
    expect(evidenceFromInputs({ ingredientsText: null, labelComplete: false }).gluten).toEqual(NE);
    expect(evidenceFromInputs({ ingredientsText: "Wheat flour, rice", labelComplete: true }).gluten)
      .toMatchObject({ level: "listed" });
    expect(evidenceFromInputs({ ingredientsText: null, labelComplete: false, tags: ["gluten"] }).gluten)
      .toMatchObject({ level: "listed" });
    expect(mergeEvidence(LIF, NE)).toMatchObject({ level: "listed" });
    expect(mergeEvidence(NL, LIF)).toEqual(LI);
    expect(mergeEvidence(undefined, NE)).toEqual(NE);
  });

  it("matches whole words, skips false positives, and normalizes FALCPA keys", () => {
    for (const [k, t, exp] of [
      ["dairy", "cocoa butter, sugar", false], ["dairy", "butter, sugar", true],
      ["tree-nut", "nutmeg, coconut", false], ["tree-nut", "mixed nuts", true],
      ["egg", "eggplant", false], ["peanut", "Ground cacahuate, water.", true],
    ] as const) expect(textNames(k, t), `${k}:${t}`).toBe(exp);
    expect(allergenKey(" Milk ")).toBe("dairy");
    expect(allergenKey("crustacean shellfish")).toBe("crustacean");
    expect(allergenRule("shellfish").major).toBe(false);
    expect(allergenRule("crustacean").major).toBe(true);
  });
});

describe("allergenFinding: major, named, crustacean and cross-contact", () => {
  it("resolves evidence precedence, label completeness, checks, crustacean and cross-contact", () => {
    for (const [k, input, exp] of [
      ["dairy", { stored: LI }, { outcome: "present", text: "Contains dairy" }],
      ["egg", { stored: NL }, { outcome: "absent", text: "No egg listed on the label" }],
      ["sesame", {}, { outcome: "unknown", text: "Check the label for sesame", checkable: true }],
      ["dairy", { tags: [] }, { outcome: "unknown" }],
      ["soy", { stored: NL, ingredientsText: "soy lecithin" }, { outcome: "present" }],
      ["soy", { stored: LIF, ingredientsText: CL }, { outcome: "present" }],
      ["soy", { ingredientsText: CL }, { outcome: "absent", text: "No soy listed on the label" }],
      ["soy", { ingredientsText: "Water, sugar" }, { outcome: "unknown" }],
      ["dairy", { ingredientsText: "Water" }, { outcome: "unknown" }],
      ["soy", { ingredientsText: CL, isLabelText: false }, { outcome: "unknown" }],
      ["dairy", { ingredientsText: "Milk, sugar", isLabelText: false }, { outcome: "present", text: "Contains dairy" }],
      ["soy", { stored: NL, isLabelText: false }, { outcome: "absent" }],
      ["mustard", { ingredientsText: "Vinegar, mustard seed, salt" }, { outcome: "present", text: "Contains mustard" }],
      ["mustard", { ingredientsText: CL }, { outcome: "unknown" }],
      ["mustard", { stored: NL, userChecked: true }, { outcome: "absent", text: "You checked this label for mustard" }],
      ["gluten", { tags: ["gluten"], userChecked: true }, { outcome: "present" }],
      ["shellfish", { ingredientsText: "Water, rice flour, salt." }, { outcome: "unknown", checkable: true }],
      ["crustacean", { ingredientsText: "Water, rice flour, salt." },
        { outcome: "absent", text: "No crustacean shellfish listed on the label" }],
      ["crustacean shellfish", { ingredientsText: "Water, rice flour, salt." }, { outcome: "absent" }],
      ["crustacean", { ingredientsText: "Water, shrimp, salt." }, { outcome: "present", text: "Contains crustacean shellfish" }],
      ["crustacean shellfish", { tags: ["crustaceans"], ingredientsText: CL },
        { outcome: "present", text: "Contains crustacean shellfish" }],
      ["peanut", { ingredientsText: "Oats. May contain peanuts." }, { outcome: "present" }],
      ["peanut", { ingredientsText: "Ground cacahuate, water." }, { outcome: "present", text: "Contains peanut" }],
    ] as const) expect(af(k, input), `${k}:${JSON.stringify(input)}`).toMatchObject(exp);
    for (const n of ["gluten", "shellfish", "mustard", "kiwi"]) {
      expect(af(n, { stored: NL })).toMatchObject({ outcome: "unknown", checkable: true });
    }
    expect(af("peanut", { stored: NL }).text.toLowerCase()).not.toMatch(/safe|free/);
    expect(af("egg", { stored: NL }).text.toLowerCase()).not.toContain("safe");
    expect(CROSS_CONTACT_NOTE).toMatch(/do not have to warn about cross-contact/);
  });

  it("expands crustacean allowance, keeps stored listed, and honors class tags", () => {
    for (const raw of ["shellfish", "Shellfish ", "  SHELLFISH"]) expect(withCrustaceanAllowance([raw])).toContain("crustacean");
    const live = labelEvidence(withCrustaceanAllowance(["shellfish"]), "Water, rice flour, salt.");
    expect(live).toHaveProperty("crustacean");
    expect(mergeStoredEvidence(live, { crustacean: LIF }).crustacean).toMatchObject({ level: "listed" });
    expect(labelEvidence(["dairy"], "Onion").dairy).toMatchObject({ level: "no_evidence" });
    const text = "Water, rice flour, salt.";
    for (const tag of ["crustaceans", "en:crustaceans", "Crustacean", "shellfish"]) {
      expect(de("crustacean", { ingredientsText: text, labelComplete: true, tags: [tag] }), tag).toEqual(LI);
    }
    for (const k of ["crustacean", "shellfish"]) {
      expect(de(k, { ingredientsText: "Water, crustaceans, salt.", labelComplete: true })).toMatchObject({ level: "listed" });
    }
    expect(de("crustacean", { ingredientsText: text, labelComplete: true, tags: ["molluscs"] })).toEqual(NL);
  });

  it("never clears crustacean on a complete label that says shellfish", () => {
    for (const text of ["Water, rice, salt. Contains: Shellfish.", "Water, shellfish, salt.", "Water, rice, salt. May contain shellfish."]) {
      expect(complete(text), text).toBe(true);
      expect(af("crustacean shellfish", { ingredientsText: text }), text)
        .toMatchObject({ outcome: "present", text: "Contains crustacean shellfish" });
    }
    for (const text of ["Water, molluscan shellfish, salt.", "Water, rice, salt. Shellfish-free."]) {
      expect(af("crustacean", { ingredientsText: text }).outcome, text).toBe("unknown");
    }
    expect(af("crustacean", { ingredientsText: "Water, clams, salt." }).outcome).toBe("absent");
    for (const foodName of ["Shellfish stock", "Shellfish freeze-dried stock"]) {
      expect(evaluatePolicy(loadProfile({ avoid_allergens: ["crustacean shellfish"] }), policyEv({
        foodName, packaged: true, ingredientsText: "Water, rice, salt.", ingredientsTextIsLabel: true,
      })).verdict, foodName).toBe("blocked");
    }
    expect(af("crustacean", { stored: NL, ingredientsText: "Water, shellfish, salt." }).outcome).toBe("present");
  });

  it("asks for a check on wheat when a complete label says gluten and not from which grain", () => {
    const open = { outcome: "unknown", text: "Check the label for wheat", checkable: true };
    for (const text of ["Water, gluten, salt.", "Water, sugar, salt. Contains: Gluten.", "Water, sugar, salt. May contain gluten.",
      "Water, corn gluten, gluten, salt.", "Water, barley malt, gluten, salt.", "Water, rice, salt. Contains: Milk Oats Gluten.",
      "Water, sugar, _gluten_, salt.", "Water, oats and natural flavor (gluten), salt.", "Water, malt and spices (contains gluten), salt.",
      "Water, sugar, salt. Contains:\nSoy\nCorn\nGluten.", "Water, rice, no artificial flavors, soy, gluten, malt or gluten.", "Water, sugar, salt. No milk, contains gluten and soy.",
      "Water, sugar, salt.\nNo artificial flavors or colors\nContains gluten.", "No artificial flavors\nWater, gluten, sugar and salt."]) {
      expect(complete(text), text).toBe(true);
      expect(af("wheat", { ingredientsText: text }), text).toMatchObject(open);
      expect(af("wheat", { stored: NL, ingredientsText: text }), text).toMatchObject(open);
      expect(labelFindings(["wheat"], text, { wheat: NL })[0], text).toMatchObject(open);
      expect(af("wheat", { ingredientsText: text, userChecked: true }).outcome, text).toBe("absent");
    }
    expect(evaluatePolicy(loadProfile({ avoid_allergens: ["wheat"] }), policyEv({
      foodName: "Seasoned strips", packaged: true, ingredientsText: "Water, gluten, salt.", ingredientsTextIsLabel: true,
    })).verdict).toBe("unverified");
    expect(af("wheat", { ingredientsText: "Water, wheat gluten, salt." }).outcome).toBe("present");
  });

  it("still clears wheat when the gluten comes from another grain, or the label says there is none", () => {
    for (const text of ["Water, barley malt, salt.", "Water, corn gluten, salt.", "Water, barley malt extract (gluten), salt.",
      "Water, salt, malt vinegar (contains gluten).", "Water, sugar, salt. Contains: gluten (oats, barley).", "WATER, SUGAR, SALT. CONTAINS GLUTEN: RYE.",
      "Water, sugar, salt. Contains gluten from barley.", "Water, rice, salt. Contains no milk, egg or gluten.", "Water, rice, salt. No gluten.",
      "Rice, corn, salt. No egg, gluten or nuts.", "Water, rice, salt. Contains no milk and gluten.", "Water, sugar, salt. Contains gluten from corn.", "Water, barley malt\n(contains: gluten), salt."]) {
      expect(af("wheat", { ingredientsText: text }).outcome, text).toBe("absent");
    }
    expect(de("wheat", { ingredientsText: "Water, rye, salt.", labelComplete: true, tags: ["gluten"] })).toEqual(NL);
  });
});

describe("completeness, hints, labelFindings and capLookupEvidence", () => {
  it("enforces complete-label rules, verbatim flag, and foreign-word rejection", () => {
    for (const [text, exp] of [
      ["Water", false], ["Onion", false], ["Water, sugar", false], ["Water, sugar.", false],
      ["Water, sugar. May contain milk", false], ["Water, rice flour, salt", false],
      ["Water, rice flour, salt.", true], ["Water, sunflower oil, soybean lecithin, salt.", true],
      ["Sugar, salt, natural flavor. Contains: soy.", true], ["Water, ???, salt.", false],
      ["Agua, leche, sugar.", false], ["Agua natural, leche natural, sugar.", false],
      ["Agua con sal (salt), leche con arroz (rice), sugar.", false],
      ["Water, leche and sugar.", false], ["Sugar, leche salt water.", false],
      ["Water, sugar, may contain", false],
    ] as const) expect(complete(text), text).toBe(exp);
    expect(complete("Sugar, salt, natural flavor. Contains: soy.", { verbatim: false })).toBe(false);
    for (const [k, t] of [["peanut", "Water, sugar"], ["peanut", "Water, sugar, salt"],
      ["dairy", "Agua, leche, sugar."], ["dairy", "Water"]]) {
      expect(de(k, { ingredientsText: t, labelComplete: complete(t) })).toEqual(NE);
    }
    for (const t of ["Agua natural, leche natural, sugar.",
      "Agua con sal (salt), leche con arroz (rice), sugar.", "Water, leche and sugar."]) {
      expect(af("dairy", { ingredientsText: t })).toMatchObject({ outcome: "unknown" });
    }
  });

  it("handles namedAllergenHints, labelFindings checks, and capLookupEvidence", () => {
    expect(namedAllergenHints("peanut, water, salt")).toContain("peanut");
    expect(namedAllergenHints("peanut, water, salt")).not.toContain("dairy");
    expect(namedAllergenHints(null)).toEqual([]);
    expect(namedAllergenHints("")).toEqual([]);
    expect(namedAllergenHints("mustard, water, salt", ["mustard"])).toContain("mustard");
    expect(namedAllergenHints("mustard, water, salt")).not.toContain("mustard");
    expect(labelFindings(["peanut"], "Oats, honey, raisins.")).toMatchObject([{ allergen: "peanut", outcome: "unknown" }]);
    expect(labelFindings(["peanut"], "Oats, honey, raisins.", undefined, ["peanut"]))
      .toMatchObject([{ allergen: "peanut", outcome: "absent", text: "You checked this label for peanut" }]);
    expect(labelFindings(["peanut"], "Oats, honey, raisins.", undefined, ["dairy"]))
      .toMatchObject([{ allergen: "peanut", outcome: "unknown" }]);
    expect(labelFindings(["peanut"], "Peanuts, honey.", undefined, ["peanut"]))
      .toMatchObject([{ allergen: "peanut", outcome: "present" }]);
    expect(capLookupEvidence()).toEqual(NE);
    expect(mergeEvidence(LI, capLookupEvidence())).toEqual(LI);
    expect(mergeEvidence(NL, capLookupEvidence())?.level).toBe("not_listed");
    expect(mergeEvidence(undefined, capLookupEvidence())).toEqual(NE);
  });
});
