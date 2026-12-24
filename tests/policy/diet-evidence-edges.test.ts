/** Phase 18 W2c edge review of lib/policy/diet-evidence.ts. */
import { describe, expect, it } from "vitest";
import { looksLikeCompleteList } from "@/lib/policy/allergens";
import { EMPTY_PROFILE, evaluatePolicy, type ConstraintProfile, type PolicyEvidence } from "@/lib/policy/constraints";
import { dietFacetOutcome, type DietEvidence } from "@/lib/policy/diet-evidence";
import type { Facet } from "@/lib/foods/facet-vocabulary";
import type { PolicyPreferenceFlag } from "@/lib/policy/facet-rules";
import { evWithFlags as verdict, policyEv } from "./_helpers";
import { makeRule } from "./profiles/_helpers";

const named = (f: Facet, foodName: string, extra: DietEvidence = {}) => dietFacetOutcome(f, { foodName, ...extra });
const lbl = (ingredientsText: string) => ({ ingredientsText, ingredientsTextIsLabel: true });

describe("cut species, pescatarian, look-alikes, Option A, holds and reason vocabulary", () => {
  it("resolves cut species, pescatarian rules, and look-alike words", () => {
    for (const [food, facet, exp] of [
      ["pork chop", "pork", "present"], ["pork chop", "beef", "absent"], ["pork chop", "meat", "present"],
      ["chicken breast", "meat", "present"], ["chicken breast", "pork", "absent"],
      ["chicken breast", "beef", "absent"], ["cornish hen", "meat", "present"],
      ["lamb chops", "pork", "absent"], ["lamb chops", "beef", "absent"],
      ["venison", "pork", "absent"], ["ground bison", "pork", "absent"], ["ground bison", "beef", "unknown"],
      ["sirloin steak", "pork", "absent"], ["sirloin steak", "beef", "present"],
      ["ground beef", "pork", "absent"], ["wild boar", "pork", "present"],
    ] as const) expect(named(facet, food), `${food}:${facet}`).toBe(exp);
    for (const f of ["Salmon", "Shrimp", "Cod, cooked", "Scallops"]) expect(verdict(f, ["pescatarian"])).toBe("allowed");
    for (const f of ["Chicken breast", "Pork chop", "Ground beef", "Turkey", "Bacon"]) {
      expect(verdict(f, ["pescatarian"])).toBe("blocked");
    }
    expect(verdict("Tuna casserole", ["pescatarian"])).toBe("unverified");

    expect(named("contains_egg", "eggplant")).not.toBe("present");
    expect(named("animal_product", "eggplant")).not.toBe("present");
    expect(verdict("Eggplant", ["no_eggs"])).not.toBe("blocked");
    expect(verdict("Eggplant", ["vegan"])).not.toBe("blocked");
    expect(named("animal_product", "coconut")).toBe("absent");
    expect(verdict("Coconut", ["vegan"])).toBe("allowed");
    expect(named("animal_product", "coconut milk")).not.toBe("present");
    for (const f of ["beef tomato", "beef tomatoes", "beefsteak tomato"]) {
      expect(named("beef", f)).toBe("unknown");
      expect(named("meat", f)).toBe("unknown");
    }
    expect(verdict("Beef tomato", ["no_beef"])).toBe("unverified");
    for (const [facet, f, exp] of [
      ["beef", "beef and tomato stew", "present"], ["shellfish", "oyster mushrooms", "unknown"],
      ["fish_seafood", "king oyster mushroom", "unknown"], ["shellfish", "oyster sauce", "present"],
      ["meat", "chicken of the woods", "unknown"], ["meat", "hot dog buns", "unknown"],
      ["meat", "meat-free mince", "unknown"], ["meat", "hamburger", "present"],
      ["alcohol", "red wine", "present"], ["meat", "fish gelatin", "unknown"],
      ["pork", "ground elk", "unknown"],
    ] as const) expect(named(facet, f), `${facet}:${f}`).toBe(exp);
    expect(named("animal_product", "crab apples")).not.toBe("present");
    expect(named("alcohol", "sherry vinegar")).not.toBe("present");
    expect(named("alcohol", "red wine vinegar")).not.toBe("present");
  });

  it("enforces Option A, explicit animal ingredients, alcohol label rule, holds and facet: reason", () => {
    const ANIMAL = ["animal_product", "meat", "pork", "beef", "fish_seafood", "shellfish"] as const;
    const FLAGS: PolicyPreferenceFlag[] = ["vegan", "vegetarian", "pescatarian", "no_pork", "no_beef"];
    const COMPLETE = [
      "Water, corn starch and sunflower oil, salt.", "Salt, olive oil, water.",
      "Canola oil, corn starch, water.", "Water, salt, sunflower oil.",
      "Water, sunflower oil or canola oil, salt.", "Rice, sugar, salt.", "Oats, sugar, salt.",
      "Water, spices (salt, pepper), rice.", "Rice, sugar, palm oil, Contains: soy.",
      "Water, soy lecithin, salt.", "Water, rice, salt.",
    ];
    const OTHER = [
      "Water; corn starch and oil; salt.", "Water, vegetable glycerin, salt.", "Water, shortening (palm), salt.",
      "Water, oil (palm (fractionated)), salt.", "Water, corn starch and oil, salt.", "Salt, oil, water.",
      "Oil, corn starch, water.", "Water, vegetable oil (sunflower), salt.",
      "Rice, sugar, vegetable oil, Contains: soy.",
    ];
    const hardRule: ConstraintProfile = {
      ...EMPTY_PROFILE,
      profileRules: { asOf: new Date("2026-09-25T00:00:00.000Z"),
        items: [makeRule("pork", "p", { hardBasis: "religious", evidenceStrength: null })] },
    };
    const evBase = { foodRefId: "f1", allergenTags: [], category: [], onEatsList: true };
    for (const t of COMPLETE) expect(looksLikeCompleteList(t, { verbatim: true }), t).toBe(true);
    expect(evaluatePolicy(hardRule, policyEv({ ...evBase, foodName: "Pork chop", profileRules: hardRule.profileRules }))
      .verdict).toBe("blocked");
    for (const t of [...COMPLETE, ...OTHER]) {
      for (const f of ANIMAL) expect(named(f, "Snack", lbl(t)), `${t}:${f}`).not.toBe("absent");
      for (const fl of FLAGS) expect(verdict("Snack", [fl], lbl(t)), `${t}:${fl}`).not.toBe("allowed");
      expect(evaluatePolicy(hardRule, policyEv({ ...evBase, foodName: "Snack", profileRules: hardRule.profileRules,
        ...lbl(t) })).verdict, t).not.toBe("allowed");
    }
    for (const t of ["Water, vegetable glycerin, salt.", "Water, shortening (palm), salt.",
      "Water, corn starch and oil, salt."]) expect(verdict("Snack", ["vegan"], lbl(t))).toBe("unverified");
    for (const [f, ex] of [
      ["meat", lbl("Rice, beef, salt.")], ["animal_product", lbl("Rice, cream, salt.")],
      ["fish_seafood", lbl("Rice, worcestershire sauce, salt.")], ["animal_product", lbl("Water, gelatin, salt.")],
      ["meat", lbl("Rice, gelatin, salt.")], ["animal_product", { ingredientsText: "Water, carmine, salt." }],
      ["animal_product", { ingredientsText: "Water, cochineal, salt." }],
    ] as const) expect(named(f, "x", ex), f).toBe("present");
    expect(verdict("Gummies", ["vegetarian"], lbl("Sugar, gelatin, water."))).toBe("blocked");
    expect(verdict("Snack", ["vegan"], lbl("Rice, sugar, honey, salt."))).toBe("blocked");
    expect(verdict("Banana", ["vegan"])).toBe("allowed");
    expect(verdict("Salmon", ["pescatarian"])).toBe("allowed");
    expect(verdict("Ground elk", ["no_pork"])).toBe("unverified");
    expect(named("alcohol", "x", lbl("Water, olive oil, salt."))).toBe("absent");
    for (const ex of [
      lbl("Water, soy sauce, salt."), lbl("Water, kefir, salt."), lbl("Rice, natural flavor, salt."),
      { ingredientsText: "Water, olive oil, salt.", ingredientsTextIsLabel: false }, lbl("Water, olive oil, salt"),
    ]) expect(named("alcohol", "x", ex)).toBe("unknown");

    const held = {
      allergenEvidence: { shellfish: { level: "listed", source: "jev", labelComplete: false, held: true } },
    } as unknown as Partial<PolicyEvidence>;
    expect(verdict("House roll", ["kosher"], { ...held, verifiedPreferenceFlags: ["kosher"] })).not.toBe("allowed");
    expect(verdict("House roll", ["kosher"], { verifiedPreferenceFlags: ["kosher"] })).toBe("allowed");
    expect(evaluatePolicy(EMPTY_PROFILE, policyEv({ ...evBase, foodName: "Chicken breast", preferenceFlags: ["vegetarian"] })))
      .toMatchObject({ verdict: "blocked", reason: "facet:meat" });
  });

  it("a complete label never clears alcohol for a brewed food, whose label does not list it", () => {
    const rule: ConstraintProfile = { ...EMPTY_PROFILE, profileRules: { asOf: new Date("2026-09-25T00:00:00.000Z"),
      items: [makeRule("alcohol", "p", { hardBasis: "religious", evidenceStrength: null })] } };
    const ruled = (foodName: string, label?: string) => evaluatePolicy(rule, policyEv({ foodRefId: "f1", allergenTags: [],
      category: [], onEatsList: true, foodName, profileRules: rule.profileRules, ...(label ? lbl(label) : {}) })).verdict;
    for (const f of ["Dry mead", "Milk stout", "Baltic porter", "Czech pilsner", "Hard seltzer", "Hard lemonade", "Makgeolli", "Kvass",
      "Pear cider", "Ginger kombucha", "Water kefir", "Soy sauce", "Soya sauce", "Soy-sauce", "Pale ales", "Tamari", "Miso paste", "Fermented plum drink", "Vanilla extract",
      "Double IPA", "Session IPAs", "Hard-seltzer", "Hard seltzers", "Oatmeal stouts", "Meads", "Spiked seltzer", "Hard iced tea",
      "Hard root beer", "Lemon shandy", "Kölsch", "Ko\u0308lsch", "Miso\u0301", "K\u00e9fir", "Bock", "Maibock", "Hard black cherry seltzer", "Hard cherry & lime seltzer", "Hard pi\u00f1a colada seltzer",
      "Hard ice tea", "Spiked tea", "Spiked egg nog", "Hard  seltzer", "Malt beverage"]) {
      expect(ruled(f, "Water, sugar, salt."), f).toBe("unverified");
      expect(ruled(f), f).toBe("unverified");
    }
    for (const f of ["Lemonade", "Seltzer water", "Porterhouse roll", "Apple cider vinegar", "Ginger beer", "Ginger ale", "Tomato sauce", "Snack", "Iced tea", "Meadow herb tea", "Root beer", "Hard tea biscuits", "Hard soda bread", "Hard root beer candy", "Hard candy lemonade", "Hard boiled eggs, iced tea", "Cherry lemonade"]) {
      expect(ruled(f, "Water, sugar, salt."), f).toBe("allowed");
    }
    expect(ruled("Beer", "Water, sugar, salt.")).toBe("blocked");
  });
});
