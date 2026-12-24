import { describe, expect, it } from "vitest";
import { badgeFor, gramsFor, searchHintText } from "@/components/ScanConfirmSheet";
import { BASE_MATCH } from "./_helpers";

describe("ScanConfirmSheet helpers", () => {
  it("formats search hints and computes portion grams with 100 g fallback", () => {
    expect(searchHintText({ brand: "Ella's Kitchen", name: "pouch" })).toBe("Ella's Kitchen pouch");
    expect([searchHintText({ name: "pouch" }), searchHintText({})]).toEqual(["pouch", ""]);
    expect([gramsFor(BASE_MATCH, 5, 2), gramsFor(BASE_MATCH, null, 1.5), gramsFor({ ...BASE_MATCH, portions: [] }, 5, 1)])
      .toEqual([180, 150, 100]);
  });

  it.each([
    [BASE_MATCH, { tone: "alert", label: "Contains apple" }],
    [{ ...BASE_MATCH, policy: { verdict: "unverified" as const }, allergenTags: [], ingredientsText: null },
      { tone: "amber", label: "No ingredient list — check the pack" }],
    [{ ...BASE_MATCH, policy: { verdict: "unverified" as const }, allergenTags: [], ingredientsText: "Rice, salt" },
      { tone: "amber", label: "Not verified — check the pack" }],
    [{ ...BASE_MATCH, policy: { verdict: "blocked" as const, reason: "avoid_list" as const }, allergenTags: ["soy"] },
      { tone: "alert", label: "On your avoid list" }],
    [{ ...BASE_MATCH, policy: { verdict: "blocked" as const, reason: "category:simple_sugars" as const }, allergenTags: ["soy"] },
      { tone: "alert", label: "On your avoid list: simple sugars" }],
  ])("badgeFor(%#) matches expected copy", (match, expected) => expect(badgeFor(match)).toEqual(expected));

  it("returns tone none when allowed", () => {
    expect(badgeFor({ ...BASE_MATCH, policy: { verdict: "allowed" }, allergenTags: [] }).tone).toBe("none");
  });
});
