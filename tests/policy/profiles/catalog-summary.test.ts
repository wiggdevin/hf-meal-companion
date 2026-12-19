import { describe, expect, it } from "vitest";
import { catalogSummaries, profileSummary } from "@/lib/policy/profiles/catalog-summary";

describe("profileSummary and catalogSummaries", () => {
  it("carries copy, boolean options, and stable catalog entries", () => {
    const milk = profileSummary("allergy_milk")!;
    expect(milk).toMatchObject({ label: "Milk allergy", hardBasis: "allergy",
      items: [{ facet: "contains_dairy", strength: "never", hardBasis: "allergy" }] });
    expect(milk.do.length).toBeGreaterThan(0);
    expect(milk.dont.length).toBeGreaterThan(0);
    expect(milk.synonyms).toContain("dairy allergy");
    expect(profileSummary("not_a_real_profile")).toBeNull();
    const halal = profileSummary("halal")!;
    expect(halal.options).toEqual(expect.arrayContaining([
      { id: "zabiha_meat_only", label: "Meat must be halal-slaughtered", default: true },
      { id: "no_non_fish_seafood", label: expect.any(String), default: false },
      { id: "no_carmine", label: expect.any(String), default: false },
    ]));
    expect(halal.options.some((o) => o.id === "gelatin_rule")).toBe(false);
    expect(profileSummary("kosher")!.options.map((o) => o.id))
      .toEqual(expect.arrayContaining(["passover", "kitniyot", "gelatin_if_certified"]));
    const summaries = catalogSummaries();
    expect(summaries.length).toBeGreaterThan(100);
    for (const s of summaries) {
      expect(s.label.length).toBeGreaterThan(0);
      expect(s.id.length).toBeGreaterThan(0);
    }
    expect(summaries).toEqual(catalogSummaries());
  });
});
