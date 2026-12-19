import { describe, expect, it } from "vitest";
import { CM_MAX, CM_MIN, FEET_MAX, FEET_MIN, INCHES_MAX, INCHES_MIN, cmToFtIn, formatHeight, ftInToCm, isValidCm, isValidFtIn }
  from "@/lib/units/height";

describe("height units", () => {
  it("round-trips whole cm, carries rounded 12in, converts, formats, and enforces ranges", () => {
    for (let cm = CM_MIN; cm <= CM_MAX; cm += 1) {
      const { ft, in: inches } = cmToFtIn(cm);
      expect(Math.abs(ftInToCm(ft, inches) - cm)).toBeLessThanOrEqual(1.3000000001);
    }
    expect(cmToFtIn(182.8)).toEqual({ ft: 6, in: 0 });
    expect([ftInToCm(5, 5), ftInToCm(6, 0)]).toEqual([165.1, 182.9]);
    expect([formatHeight(165.1, "ft_in"), formatHeight(165.1, "cm"), formatHeight(null, "ft_in")])
      .toEqual(["5 ft 5 in", "165.1 cm", "—"]);
    expect([CM_MIN, CM_MAX, FEET_MIN, FEET_MAX, INCHES_MIN, INCHES_MAX]).toEqual([50, 260, 3, 8, 0, 11]);
    expect([isValidCm(50), isValidCm(260), isValidCm(49.9)]).toEqual([true, true, false]);
    expect([isValidFtIn(3, 0), isValidFtIn(8, 11), isValidFtIn(5, 12), isValidFtIn(2, 11)]).toEqual([true, true, false, false]);
  });
});
