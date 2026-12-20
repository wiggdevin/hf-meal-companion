import { describe, expect, it } from "vitest";
import { unionNonOverlapping, type Interval } from "@/lib/health/intervals";

const iv = (start: number, end: number, value: number, preferred = false): Interval => ({ start, end, value, preferred });

describe("unionNonOverlapping", () => {
  it.each<[string, Interval[], number]>([
    ["empty", [], 0], ["disjoint", [iv(0, 100, 10), iv(200, 300, 20)], 30],
    ["adjacent", [iv(0, 100, 10), iv(100, 200, 20)], 30],
    ["preferred second", [iv(50, 150, 600), iv(0, 100, 1000, true)], 1300],
    ["preferred first", [iv(0, 100, 1000, true), iv(50, 150, 600)], 1300],
    ["covered by preferred", [iv(0, 200, 2000, true), iv(50, 150, 900)], 2000],
    ["duplicate instant", [iv(500, 500, 7), iv(500, 500, 7)], 7],
    ["instant inside claimed", [iv(0, 100, 10, true), iv(50, 50, 99)], 10],
    ["reversed ends", [iv(100, 0, 10)], 10],
  ])("%s -> %i", (_l, intervals, expected) => { expect(unionNonOverlapping(intervals)).toBe(expected); });
});
