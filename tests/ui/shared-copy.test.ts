import { describe, expect, it } from "vitest";
import { NUTRIENT_CODES, nutrientLabel, TRACKED_MICROS, visibleNutrientCodes } from "@/lib/nutrients/codes";
import { syncErrorCopy } from "@/components/SyncStatus";

describe("shared display copy", () => {
  it("gives every nutrient code a label with no underscore or abbreviation, and humanizes unknown codes", () => {
    for (const code of NUTRIENT_CODES) {
      const label = nutrientLabel(code);
      expect(label).not.toMatch(/_|\b(rae|dfe|calc|kcal)\b/i);
      expect(label[0]).toBe(label[0].toUpperCase());
    }
    expect(TRACKED_MICROS.map(nutrientLabel)).toContain("Folate");
    expect([nutrientLabel("vitamin_a_rae"), nutrientLabel("omega_3")]).toEqual(["Vitamin A", "Omega 3"]);
  });
  it("shows one Calories row: reported when it has a value, else calculated", () => {
    const codes = ["energy_kcal", "energy_kcal_calc", "protein"];
    expect(visibleNutrientCodes(codes)).toEqual(["energy_kcal", "protein"]);
    expect(visibleNutrientCodes(codes, (c) => c !== "energy_kcal")).toEqual(["energy_kcal_calc", "protein"]);
    expect(visibleNutrientCodes(["energy_kcal_calc", "fat_total"])).toEqual(["energy_kcal_calc", "fat_total"]);
  });
  it.each([
    ["GET /api/sync/changes?since=4 failed with 500", "Couldn't sync just now"],
    ["POST /api/sync/ops failed with 401", "Sign in again to sync"],
    ["Failed to fetch", "Couldn't reach the server"], ["Load failed", "Couldn't reach the server"],
    ["Food snapshot page did not advance food:abc", "Couldn't sync just now"],
  ])("syncErrorCopy(%j) hides internals -> %j", (raw, expected) => { expect(syncErrorCopy(raw)).toBe(expected); });
});
