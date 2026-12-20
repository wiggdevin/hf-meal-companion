import { describe, expect, it } from "vitest";
import { acceptReading, isPersistentScanFailure, pruneHistory, SCAN_ERROR_THRESHOLD, type Reading } from "@/lib/barcode/quorum";

const r = (text: string, at: number): Reading => ({ text, format: "EAN-13", at });
describe("quorum helpers", () => {
  it.each([
    [[], r("4006381333931", 1000), undefined, null],
    [[r("4006381333931", 1000)], r("4006381333931", 1400), undefined, "4006381333931"],
    [[r("4006381333931", 1000)], r("4006381333931", 2600), undefined, null],
    [[r("4006381333931", 1000), r("0036000291452", 1100)], r("4006381333931", 1200), undefined, null],
    [[r("9", 1000), r("9", 1100)], r("9", 1200), 3, "9"],
    [[r("9", 1000)], r("9", 1100), 3, null],
  ])("acceptReading(%#) -> %s", (h, next, q, exp) => expect(acceptReading(h, next, q)).toBe(exp));

  it("flips at SCAN_ERROR_THRESHOLD and prunes by window and tail cap", () => {
    expect([0, SCAN_ERROR_THRESHOLD - 1, SCAN_ERROR_THRESHOLD].map(isPersistentScanFailure)).toEqual([false, false, true]);
    expect(pruneHistory([r("a", 100), r("b", 1900), r("c", 1950)], 2000)).toEqual([r("b", 1900), r("c", 1950)]);
    expect(pruneHistory([r("a", 1), r("b", 2), r("c", 3)], 3, 2)).toEqual([r("b", 2), r("c", 3)]);
  });
});
