import { describe, expect, it } from "vitest";
import { PROFILE_DEFINITIONS, profileDefinition } from "@/lib/policy/profiles/catalog";
import { buildProfileInstance, loadProfileCatalog, profileDefinitionFrom } from "@/lib/policy/profiles/loader";
import { isActiveHardRule, parseRuleId } from "@/lib/policy/profiles/types";
import { makeRawProfile } from "./_helpers";

const milk = makeRawProfile({
  id: "allergy_milk", label: "Milk allergy", category: "allergy_intolerance", hard_avoid_facets: ["contains_dairy"],
  requires_user_confirmation: false, clinician_note: false, evidence: { strength: "regulatory", note: null },
  hard_basis: "allergy", existing_facets_used: ["contains_dairy"],
});
const pesco = makeRawProfile({
  id: "pescatarian_plus_poultry", label: "Mostly pescatarian, sometimes chicken", category: "ethical_lifestyle",
  soft_limit_facets: ["red_meat"], prefer_facets: ["omega3_rich"],
  flex_model: { base: { facet: "meat", strength: "avoid" },
    exceptions: [{ facet: "poultry", allowance: "sometimes", strength: "allowed_in_budget" }] },
  existing_facets_used: ["meat"], new_facets_needed: ["poultry", "omega3_rich", "red_meat"],
});
const maoi = makeRawProfile({
  id: "maoi", label: "MAO inhibitor", category: "medication_interaction",
  hard_avoid_facets: ["tyramine_rich", "alcohol"], soft_limit_facets: ["caffeine"],
  target_modifiers: { label_list: "phenelzine: ..." }, evidence: { strength: "strong", note: null },
  hard_basis: "user_confirmed_safety", existing_facets_used: ["alcohol"],
  new_facets_needed: ["caffeine", "tyramine_rich"],
});

describe("profile catalog loader (§9 R5)", () => {
  it("builds typed templates, enforces confirmation/expiry, and loads the 124-profile catalog", () => {
    const def = profileDefinitionFrom(milk);
    expect(def.templates).toHaveLength(1);
    expect(def.templates[0]).toMatchObject({
      facet: "contains_dairy", strength: "never", hardBasis: "allergy", evidenceStrength: "regulatory", expiresAt: null,
    });
    expect(parseRuleId(def.templates[0].id)).toEqual({ profileId: "allergy_milk", facet: "contains_dairy" });
    expect(Object.fromEntries(profileDefinitionFrom(pesco).templates.map((t) => [t.facet, t.strength])))
      .toEqual({ meat: "avoid", poultry: "sometimes", red_meat: "limit", omega3_rich: "prefer" });
    expect([...loadProfileCatalog([milk, pesco]).keys()]).toEqual(["allergy_milk", "pescatarian_plus_poultry"]);

    const params = { source: "user_stated" as const, confirmedAt: "2026-09-24T00:00:00Z" };
    const un = buildProfileInstance(def, params);
    expect(un.rules[0].confirmation).toBe("unconfirmed");
    expect(isActiveHardRule(un.rules[0], new Date("2026-09-24"))).toBe(false);
    const cf = buildProfileInstance(def, { ...params, confirmations: [{ facet: "contains_dairy", confirmed: true }] });
    expect(cf.rules[0].confirmation).toBe("confirmed");
    expect(isActiveHardRule(cf.rules[0], new Date("2026-09-24"))).toBe(true);
    const mi = buildProfileInstance(profileDefinitionFrom(maoi), { ...params, confirmations: [
      { facet: "tyramine_rich", confirmed: true, expiresAt: "2026-01-01T00:00:00Z" },
      { facet: "alcohol", confirmed: false },
    ] });
    const tyra = mi.rules.find((r) => r.facet === "tyramine_rich")!;
    const alc = mi.rules.find((r) => r.facet === "alcohol")!;
    expect(tyra.confirmation).toBe("confirmed");
    expect(alc.confirmation).toBe("declined");
    expect(isActiveHardRule(tyra, new Date("2026-09-24"))).toBe(false);
    expect(isActiveHardRule(alc, new Date("2026-09-24"))).toBe(false);
    expect(buildProfileInstance(profileDefinitionFrom(pesco), params).rules.every((r) => r.confirmation === "confirmed"))
      .toBe(true);

    expect(PROFILE_DEFINITIONS.size).toBe(124);
    expect(profileDefinition("allergy_milk")?.hardBasis).toBe("allergy");
    expect(profileDefinition("celiac")?.hardBasis).toBe("celiac");
    expect(profileDefinition("no-such-profile")).toBeUndefined();
    const soft = [...PROFILE_DEFINITIONS.values()].find((d) => d.category === "medical_condition" && d.hardBasis === null);
    expect(soft?.templates.every((t) => t.strength !== "never")).toBe(true);
  });
});
