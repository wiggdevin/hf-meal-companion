import { describe, expect, it } from "vitest";
import { rollUpDay } from "./daily";
import type { NormalizedSample } from "@/lib/health/contract";

const sample = (value: number, unit: string): NormalizedSample => ({
  type: "body_mass", value, unit, tz: "America/New_York",
  start_time: "2026-09-13T12:00:00.000Z", end_time: "2026-09-13T12:00:00.000Z",
});
describe("rollUpDay body_mass canonicalization", () => {
  it("converts lb to kg instead of trusting raw value", () => {
    const kg = rollUpDay([sample(140, "lb")], "America/New_York").body_mass_kg;
    expect(kg).not.toBe(140);
    expect(kg).toBeCloseTo(63.503, 2);
  });
  it("passes canonical kg through unchanged", () => {
    expect(rollUpDay([sample(63.5, "kg")], "America/New_York").body_mass_kg).toBeCloseTo(63.5, 3);
  });
});
