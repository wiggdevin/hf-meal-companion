import { describe, expect, it } from "vitest";
import { canonicalUnit, LB_PER_KG, toCanonical } from "@/lib/health/units";

describe("toCanonical", () => {
  it.each([
    ["body_mass", "kg"], ["step_count", "count"], ["active_energy", "kcal"], ["basal_energy", "kcal"],
    ["sleep_asleep", "min"], ["sleep_in_bed", "min"], ["resting_heart_rate", "bpm"], ["hrv_sdnn", "ms"], ["readiness_score", "score"],
  ] as const)("maps %s to canonical unit %s", (type, unit) => {
    expect(canonicalUnit(type)).toBe(unit);
  });
  it("converts pounds, passthrough, grams, hours, seconds, and kilojoules", () => {
    expect(LB_PER_KG).toBe(2.2046226218);
    expect(toCanonical("body_mass", 127, "lb")).toEqual({ value: 57.606231, unit: "kg" });
    expect(toCanonical("step_count", 8123, "count")).toEqual({ value: 8123, unit: "count" });
    expect(toCanonical("body_mass", 57606, "g").value).toBeCloseTo(57.606, 3);
    expect(toCanonical("sleep_asleep", 7.5, "h")).toEqual({ value: 450, unit: "min" });
    expect(toCanonical("sleep_in_bed", 28800, "s")).toEqual({ value: 480, unit: "min" });
    expect(toCanonical("active_energy", 418.4, "kJ")).toEqual({ value: 100, unit: "kcal" });
  });
  it("throws on an unknown unit rather than guessing", () => {
    expect(() => toCanonical("body_mass", 127, "stone")).toThrow(/unknown unit "stone" for body_mass/);
    expect(() => toCanonical("step_count", 10, "kcal")).toThrow(/unknown unit/);
  });
});
