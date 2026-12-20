import { describe, expect, it } from "vitest";
import { activeHardRulesFor } from "@/lib/policy/profiles/account-rules";
import {
  LEGACY_PREFERENCE_FLAGS, legacyInstanceFromCatalog, legacyProfileIdsFor,
  profileInstancesForLegacyFlag, profileInstancesForLegacyFlags,
} from "@/lib/policy/profiles/legacy-flags";
import { rankFoods } from "@/lib/policy/profiles/rank-foods";
import { PREFERENCE_FLAGS } from "@/lib/profile/onboarding-state";

const NOW = "2026-09-24T00:00:00Z";

describe("legacy preference flags bridge", () => {
  it("maps the 12 enforced flags, flattens sets, forwards rules/prefers, and guards safety items", () => {
    expect([...LEGACY_PREFERENCE_FLAGS].sort()).toEqual([...PREFERENCE_FLAGS].sort());
    expect(profileInstancesForLegacyFlags(["halal", "no_peanuts"], NOW).map((i) => i.profileId).sort())
      .toEqual(["allergy_peanut", "halal"]);
    expect(profileInstancesForLegacyFlags([], NOW)).toEqual([]);
    expect([...legacyProfileIdsFor(["no_shellfish", "no_pork", "halal"])].sort())
      .toEqual(["allergy_crustacean", "allergy_mollusc", "halal", "legacy_no_pork"]);
    for (const [flag, expectedIds] of [
      ["vegetarian", ["vegetarian_lacto_ovo"]], ["vegan", ["vegan"]], ["pescatarian", ["pescatarian"]],
      ["no_shellfish", ["allergy_crustacean", "allergy_mollusc"]], ["no_eggs", ["allergy_egg"]],
      ["no_soy", ["allergy_soy"]], ["no_peanuts", ["allergy_peanut"]], ["low_fodmap", ["ibs_low_fodmap"]],
      ["halal", ["halal"]], ["kosher", ["kosher"]],
    ] as const) {
      const instances = profileInstancesForLegacyFlag(flag, NOW);
      expect(instances.map((i) => i.profileId).sort(), flag).toEqual([...expectedIds].sort());
      for (const inst of instances) {
        expect(inst).toMatchObject({ confirmedAt: NOW, source: "user_stated" });
        for (const r of inst.rules) {
          if (r.strength === "never" && r.hardBasis !== null) {
            expect(r.confirmation).toBe("confirmed");
            expect(r.hardBasis).not.toBe("user_confirmed_safety");
          }
        }
      }
    }
    for (const flag of ["no_pork", "no_beef"] as const) {
      const [inst] = profileInstancesForLegacyFlag(flag, NOW);
      expect(inst.rules).toHaveLength(1);
      expect(inst.rules[0]).toMatchObject({ strength: "never", hardBasis: "user_rule", confirmation: "confirmed" });
      expect(inst.rules[0].facet).toMatch(/^contains_ingredient:/);
    }
    const halalRules = activeHardRulesFor(profileInstancesForLegacyFlag("halal", NOW), new Date(NOW)).items;
    expect(halalRules.length).toBeGreaterThan(0);
    expect(halalRules.every((r) => r.profileId === "halal")).toBe(true);
    const ranked = rankFoods(profileInstancesForLegacyFlag("vegan", NOW), { protein_dense: "present" });
    expect(ranked.score).toBeGreaterThan(0);
    expect(ranked.reasons.some((r) => r.facet === "protein_dense")).toBe(true);
    const fava = legacyInstanceFromCatalog("g6pd_deficiency", NOW)!.rules.find((r) => r.facet === "fava_bean");
    expect(fava?.hardBasis).toBe("user_confirmed_safety");
    expect(fava?.confirmation).not.toBe("confirmed");
  });
});
