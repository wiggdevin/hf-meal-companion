/** Sparkline geometry tested through its exported pure helper (gap-versus-line rule). */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import Sparkline, { sparklineSegments } from "@/components/Sparkline";

describe("sparklineSegments", () => {
  it("breaks the path at a null instead of drawing through zero", () => {
    const segments = sparklineSegments([1, 2, null, 4], 100, 20);
    expect(segments).toHaveLength(2);
    expect(segments[0].split("L").length).toBe(2);
  });
  it("returns no segment for an isolated point and none at all for all nulls", () => {
    expect(sparklineSegments([null, 5, null], 100, 20)).toEqual([]);
    expect(sparklineSegments([null, null], 100, 20)).toEqual([]);
  });
  it("draws a flat series down the middle rather than dividing by zero", () => {
    expect(sparklineSegments([3, 3, 3], 100, 20)[0]).toMatch(/^M0,10 L50,10 L100,10$/);
  });
  it("draws a reading between two gaps as a dot, and marks a place with a dot only where it has a value", () => {
    const drawn = (mark?: number) => renderToStaticMarkup(createElement(Sparkline, { points: [1, 2, null, 4, null], width: 100, height: 20, label: "Steps", mark }));
    expect([...drawn().matchAll(/stroke-width="([\d.]+)"/g)].map((m) => m[1])).toEqual(["1.5", "4"]);
    expect(drawn()).not.toContain("data-mark");
    expect(drawn(3)).toMatch(/data-mark="3" x1="75" x2="75".*<circle cx="75" cy="0"/);
    expect([drawn(2).includes("data-mark"), drawn(2).includes("<circle")]).toEqual([true, false]);
  });
});
