import { describe, expect, it } from "vitest";
import { FACET_THRESHOLDS } from "@/lib/foods/facet-thresholds";
import { evaluatePolicy, resolvePolicyVerdict, type PolicyEvidence } from "@/lib/policy/constraints";
import { FACET_RULES, type PolicyPreferenceFlag } from "@/lib/policy/facet-rules";
import { TEST_PROFILE as DEFAULT_PROFILE } from "@/tests/helpers/constraint-profile";
import { policyEv } from "./_helpers";

const ev = (over: Partial<PolicyEvidence> = {}) => policyEv({
  allergenTags: [], category: [], facetAction: "exclude", checkedAllergens: ["gluten", "dairy", "apple"], ...over,
});
const evalEv = (over: Partial<PolicyEvidence>) => evaluatePolicy(DEFAULT_PROFILE, ev(over));
const judge = (facet: keyof typeof FACET_THRESHOLDS, kind: "present" | "absent") => ({
  p: FACET_THRESHOLDS[facet].exclude[kind], rubricVersion: 1, judgedAt: "2026-09-20T00:00:00.000Z",
});
const noJev = (r: ReturnType<typeof evalEv>) => expect(r.marks?.some((m) => m.source === "jev")).toBe(false);

describe("policy evidence precedence", () => {
  it("resolves blockers by source precedence ahead of Jev without emitting Jev marks", () => {
    expect(resolvePolicyVerdict([
      { facet: "meat", source: "jev", outcome: "present" }, { facet: "beans", source: "category", outcome: "present" },
      { facet: "egg", source: "ingredient", outcome: "present" }, { facet: "avoid_list", source: "avoid", outcome: "present" },
      { facet: "gluten", source: "floor", outcome: "present" },
    ])).toEqual({ verdict: "blocked", reason: "allergen:gluten" });

    const floor = evalEv({ allergenTags: ["gluten"], preferenceFlags: ["no_eggs"],
      facets: { contains_egg: judge("contains_egg", "absent") } });
    expect(floor).toMatchObject({ verdict: "blocked", reason: "allergen:gluten" });
    expect(floor.marks?.[0]).toEqual({ facet: "gluten", source: "floor", outcome: "present" });
    noJev(floor);

    const avoid = evalEv({ onAvoidList: true, category: ["beans"], preferenceFlags: ["low_fodmap"],
      facets: { beans: judge("beans", "absent") } });
    expect(avoid).toMatchObject({ verdict: "blocked", reason: "avoid_list" });
    expect(avoid.marks?.[0]?.source).toBe("avoid");
    expect(avoid.marks?.map((m) => m.source)).toContain("category");
    noJev(avoid);

    const ing = evalEv({ allergenTags: ["egg"], preferenceFlags: ["no_eggs"],
      facets: { contains_egg: judge("contains_egg", "absent") } });
    expect(ing).toMatchObject({ verdict: "blocked", reason: "allergen:egg" });
    expect(ing.marks?.[0]).toEqual({ facet: "contains_egg", source: "ingredient", outcome: "present" });

    const fodmap = evalEv({ category: ["onion_garlic"], preferenceFlags: ["low_fodmap"],
      facets: { onion_garlic: judge("onion_garlic", "absent") } });
    expect(fodmap).toMatchObject({ verdict: "blocked", reason: "category:onion_garlic" });
    expect(fodmap.marks?.[0]).toEqual({ facet: "onion_garlic", source: "category", outcome: "present" });
    expect(fodmap.marks?.filter((m) => m.source === "category")).toEqual([
      { facet: "onion_garlic", source: "category", outcome: "present" },
      { facet: "beans", source: "category", outcome: "absent" },
    ]);
    noJev(fodmap);
  });

  it("stays unverified when deterministic evidence is missing, regardless of Jev", () => {
    for (const [over, mark] of [
      [{ allergenTags: null, onEatsList: true, preferenceFlags: ["no_eggs"],
        facets: { contains_egg: judge("contains_egg", "absent") } },
        { facet: "contains_egg", source: "ingredient", outcome: "unknown" }],
      [{ allergenTags: [], preferenceFlags: ["no_eggs"], facets: { contains_egg: judge("contains_egg", "present") } },
        { facet: "contains_egg", source: "ingredient", outcome: "unknown" }],
      [{ allergenTags: null, category: null, preferenceFlags: ["vegetarian"], facets: {} },
        { facet: "meat", source: "ingredient", outcome: "unknown" }],
    ] as [Partial<PolicyEvidence>, Record<string, unknown>][]) {
      const r = evalEv(over);
      expect(r.verdict).toBe("unverified");
      expect(r.marks ?? []).toContainEqual(mark);
    }
    for (const k of ["present", "absent"] as const) {
      const r = evalEv({ category: null, preferenceFlags: ["low_fodmap"],
        facets: { onion_garlic: judge("onion_garlic", k), beans: judge("beans", k) } });
      expect(r.verdict).toBe("unverified");
      expect(r.marks?.filter((m) => m.source === "category")).toEqual([
        { facet: "onion_garlic", source: "category", outcome: "unknown" },
        { facet: "beans", source: "category", outcome: "unknown" },
        { facet: "banned_categories", source: "category", outcome: "unknown" },
      ]);
      noJev(r);
    }
    const markRes = evalEv({ facetAction: "mark", preferenceFlags: ["vegetarian"],
      facets: { meat: { ...judge("meat", "present"), p: FACET_THRESHOLDS.meat.mark.present } } });
    expect(markRes.verdict).toBe("unverified");
    noJev(markRes);
  });

  it("blocks every preference deterministically and requires certification for halal/kosher", () => {
    const names: Record<PolicyPreferenceFlag, string> = {
      vegetarian: "Chicken breast", vegan: "Whole milk", pescatarian: "Chicken breast", no_pork: "Pork chop",
      no_beef: "Beef brisket", no_shellfish: "Shrimp", no_eggs: "Eggs", no_soy: "Tofu",
      no_peanuts: "Peanuts", low_fodmap: "", halal: "Pork chop", kosher: "Pork chop",
    };
    for (const flag of Object.keys(FACET_RULES) as PolicyPreferenceFlag[]) {
      const facet = FACET_RULES[flag][0].facet;
      const r = evalEv({ preferenceFlags: [flag],
        ...(flag === "low_fodmap" ? { category: [facet] } : { foodName: names[flag] }) });
      expect(r.verdict, flag).toBe("blocked");
      expect(r.marks ?? []).toContainEqual(expect.objectContaining({
        facet, source: flag === "low_fodmap" ? "category" : "ingredient", outcome: "present",
      }));
    }
    for (const flag of ["halal", "kosher"] as const) {
      const facets = Object.fromEntries(FACET_RULES[flag].map(({ facet }) => [facet, judge(facet, "absent")]));
      const r = evalEv({ preferenceFlags: [flag], facets });
      expect(r.verdict).toBe("unverified");
      expect(r.marks ?? []).toContainEqual({ facet: flag, source: "ingredient", outcome: "unknown" });
    }
    expect(evalEv({ preferenceFlags: ["halal"], verifiedPreferenceFlags: ["halal"], facets: {} }).verdict).toBe("allowed");
    expect(evalEv({ preferenceFlags: ["halal"], verifiedPreferenceFlags: ["halal"], foodName: "Pork chop" }).verdict)
      .toBe("blocked");
    expect(evalEv({ allergenTags: null, onEatsList: true, preferenceFlags: ["kosher"],
      verifiedPreferenceFlags: ["kosher"], facets: {} }).verdict).toBe("allowed");
  });
});
