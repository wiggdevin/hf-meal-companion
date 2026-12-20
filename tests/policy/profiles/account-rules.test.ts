import { describe, expect, it } from "vitest";
import { activeHardRulesFor } from "@/lib/policy/profiles/account-rules";
import type { RuleItem } from "@/lib/policy/profiles/types";
import { makeInstance, makeRule } from "./_helpers";

const NOW = new Date("2026-09-24T00:00:00Z");
const r = (pid: string, facet: string, over: Partial<RuleItem> = {}) =>
  makeRule(facet, pid, { hardBasis: "user_rule", evidenceStrength: null, ...over });

describe("activeHardRulesFor", () => {
  it("filters confirmed unexpired hard rules across instances", () => {
    for (const [instances, exp] of [
      [[makeInstance("allergy_peanut", [r("allergy_peanut", "contains_peanut", { hardBasis: "allergy" })])],
        ["contains_peanut"]],
      [[makeInstance("atelvia_interaction", [r("atelvia_interaction", "contains_ingredient:calcium",
        { hardBasis: "user_confirmed_safety", confirmation: "unconfirmed" })])], []],
      [[makeInstance("atelvia_interaction", [r("atelvia_interaction", "contains_ingredient:calcium",
        { hardBasis: "user_confirmed_safety" })])], ["contains_ingredient:calcium"]],
      [[makeInstance("ibs_low_fodmap", [r("ibs_low_fodmap", "fodmap_fructan", { strength: "limit", hardBasis: null })])], []],
      [[makeInstance("halal", [r("halal", "pork", { hardBasis: "religious", expiresAt: "2026-01-01T00:00:00Z" })])], []],
      [[makeInstance("vegan", [r("vegan", "gelatin", { confirmation: "declined" })])], []],
      [[makeInstance("halal", [r("halal", "pork", { hardBasis: "religious" })]),
        makeInstance("allergy_egg", [r("allergy_egg", "contains_egg", { hardBasis: "allergy" })])],
        ["contains_egg", "pork"]],
    ] as const) {
      expect(activeHardRulesFor([...instances], NOW).items.map((i) => i.facet).sort()).toEqual(exp);
    }
  });
});
