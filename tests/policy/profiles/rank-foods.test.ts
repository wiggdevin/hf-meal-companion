import { describe, expect, it } from "vitest";
import { evaluatePolicy } from "@/lib/policy/constraints";
import { rankFoods, type RankResult } from "@/lib/policy/profiles/rank-foods";
import { TEST_PROFILE } from "@/tests/helpers/constraint-profile";
import { policyEv } from "../_helpers";
import { makeInstance, makeRule } from "./_helpers";

describe("rankFoods (§4 map §7.2, §9 R5)", () => {
  it("never alters verdicts, scores confirmed soft rules only, and ignores never rules", () => {
    const ev = policyEv({ allergenTags: [], category: [] });
    const before = evaluatePolicy(TEST_PROFILE, ev);
    const soft = (facet: string, pid: string, strength: "limit" | "prefer" | "avoid",
      confirmation: "confirmed" | "unconfirmed" = "confirmed") =>
      makeRule(facet, pid, { strength, hardBasis: null, evidenceStrength: "moderate", confirmation });
    const flex = makeInstance("flexitarian", [soft("meat", "flexitarian", "limit")]);
    expect(rankFoods([makeInstance("flexitarian", [soft("meat", "flexitarian", "limit", "unconfirmed")])],
      { meat: "present" }).score).toBe(0);
    expect(rankFoods([flex], { meat: "present" }).score).toBe(-2);
    expect(rankFoods([flex], { meat: "absent" }).score).toBe(0);
    expect(rankFoods([flex], {}).score).toBe(0);
    expect(evaluatePolicy(TEST_PROFILE, ev)).toEqual(before);
    const empty: RankResult = rankFoods([], {});
    expect(Object.keys(empty).sort()).toEqual(["reasons", "score"]);
    const combo = rankFoods([makeInstance("pescatarian_plus_poultry", [
      soft("omega3_rich", "pescatarian_plus_poultry", "prefer"), soft("red_meat", "pescatarian_plus_poultry", "avoid"),
    ])], { omega3_rich: "present", red_meat: "present" });
    expect(combo.score).toBe(3 - 5);
    expect(combo.reasons).toHaveLength(2);
    expect(rankFoods([makeInstance("allergy_milk", [makeRule("contains_dairy", "allergy_milk",
      { hardBasis: "allergy", evidenceStrength: "regulatory" })])], { contains_dairy: "present" }))
      .toEqual({ score: 0, reasons: [] });
  });
});
