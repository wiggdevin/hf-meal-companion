import { readFileSync } from "node:fs";
import { relative } from "node:path";
import { describe, expect, it } from "vitest";
import { ROOT, walkFiles } from "./_helpers";

/** DESIGN.md §Typography/§Shapes & KIT.md §1: every literal size, radius, and alpha stays on scale. */
const TYPE_STEPS = new Set([12, 14, 16, 20, 28, 40, 64]);
const RADIUS_STEPS = new Set([12, 16, 24, 32, 9999]);
const WHITE_ALPHA = new Set([0.05, 0.08, 0.12, 0.2, 0.4, 0.7]);
const BLACK_ALPHA = new Set([0.05, 0.12, 0.2, 0.3, 0.5, 0.8]);
const OPACITY = new Set([0, 40, 60, 70, 100]);
const FILES = walkFiles(["components", "app"], [".ts", ".tsx"], { skipTests: true });

function offenders(pattern: RegExp, allowed: Set<number>, scale = 1): string[] {
  return FILES.flatMap((path) => Array.from(readFileSync(path, "utf8").matchAll(pattern))
    .filter((m) => !allowed.has(Number(m[1]) * scale))
    .map((m) => `${relative(ROOT, path)}: ${m[0]}`));
}

describe("the design scales", () => {
  it("uses only the seven type steps", () => {
    expect(offenders(/fontSize: (\d+)/g, TYPE_STEPS)).toEqual([]);
    expect(offenders(/text-\[(\d+)px\]/g, TYPE_STEPS)).toEqual([]);
  });

  it("uses only the opacity scale", () => {
    expect(offenders(/rgba\(255, ?255, ?255, ?(\d*\.?\d+)\)/g, WHITE_ALPHA)).toEqual([]);
    expect(offenders(/rgba\(0, ?0, ?0, ?(\d*\.?\d+)\)/g, BLACK_ALPHA)).toEqual([]);
    expect(offenders(/\bopacity-(\d+)\b/g, OPACITY)).toEqual([]);
    expect(offenders(/opacity: (\d*\.?\d+)[,} ]/g, OPACITY, 100)).toEqual([]);
  });

  it("uses only the five radius steps", () => {
    expect(offenders(/borderRadius: (\d+)/g, RADIUS_STEPS)).toEqual([]);
    expect(offenders(/rounded-\[(\d+)px\]/g, RADIUS_STEPS)).toEqual([]);
  });
});
