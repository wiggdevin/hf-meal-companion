import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CONDITION_RULES } from "@/lib/policy/condition-rules";
import { evaluatePolicy } from "@/lib/policy/constraints";
import {
  availableConditionPacks, CLINICIAN_ADVICE_FIRST_NOTE as NOTE, conditionPackFrom, conditionPacks, conditionPacksEnabled,
} from "@/lib/policy/profiles/condition-packs";
import type { RawProfile } from "@/lib/policy/profiles/schema";
import { isActiveHardRule } from "@/lib/policy/profiles/types";
import { policyEv } from "../_helpers";
import { makeRawProfile, makeRule, PROFILE_NO_ALLERGENS } from "./_helpers";

const ht = makeRawProfile({
  id: "hypertension", soft_limit_facets: ["high_sodium"], evidence: { strength: "strong", note: null },
  citations: [{ id: "dash_source", ref: "DASH", url: "https://example.com" }],
});
const maoi = makeRawProfile({
  id: "maoi_like", category: "clinician_directive", hard_avoid_facets: ["tyramine_rich"],
  hard_basis: "user_confirmed_safety", citations: [{ id: "src1", ref: "r", url: "u" }],
});

describe("condition packs (§4, §9 R5)", () => {
  it("builds soft/safety packs, keeps diagnoses inert, gates on flag === '1', and resolves citations", () => {
    expect(CONDITION_RULES).toEqual([]);
    const p1 = conditionPackFrom(ht)!;
    expect(p1).toMatchObject({ clinicianNote: NOTE, confirmableSafetyItems: [],
      softRules: [{ facet: "high_sodium", strength: "limit", evidenceStrength: "strong", sourceCitationId: "dash_source" }] });
    const p2 = conditionPackFrom(maoi)!;
    expect(p2.confirmableSafetyItems).toEqual([{ facet: "tyramine_rich", hardBasis: "user_confirmed_safety" }]);
    const un = makeRule("tyramine_rich", p2.profileId, { confirmation: "unconfirmed" });
    expect(isActiveHardRule(un, new Date())).toBe(false);
    expect(evaluatePolicy(PROFILE_NO_ALLERGENS, policyEv({ allergenTags: [], category: [],
      ingredientsText: "tyramine-rich aged cheese", profileRules: { items: [un], asOf: new Date() } })).verdict)
      .toBe("allowed");
    expect(isActiveHardRule({ ...un, confirmation: "confirmed" }, new Date())).toBe(true);
    expect(conditionPackFrom(makeRawProfile({ id: "allergy_milk", category: "allergy_intolerance",
      hard_basis: "allergy", hard_avoid_facets: ["contains_dairy"] }))).toBeNull();
    expect(conditionPackFrom(makeRawProfile({ id: "ulcerative_colitis" }))).toBeNull();

    for (const [val, exp] of [[undefined, false], ["true", false], ["1", true]] as const) {
      expect(conditionPacksEnabled({ CONDITION_PACKS_ENABLED: val })).toBe(exp);
    }
    expect(availableConditionPacks([ht, maoi], { CONDITION_PACKS_ENABLED: undefined })).toEqual([]);
    expect(availableConditionPacks([ht, maoi], { CONDITION_PACKS_ENABLED: "1" })).toHaveLength(2);
    const doc = JSON.parse(readFileSync("docs/research/dietary-profiles.draft.json", "utf8")) as { profiles: RawProfile[] };
    const packs = conditionPacks(doc.profiles);
    expect(packs.length).toBeGreaterThan(10);
    expect(packs.every((p) => p.clinicianNote === NOTE)).toBe(true);
    const byId = new Map(doc.profiles.map((p) => [p.id, p]));
    for (const p of packs) {
      const ids = new Set(byId.get(p.profileId)!.citations.map((c) => c.id));
      for (const r of p.softRules) if (r.sourceCitationId !== null) expect(ids.has(r.sourceCitationId)).toBe(true);
    }
  });
});
