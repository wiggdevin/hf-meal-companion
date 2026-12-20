import { describe, expect, it } from "vitest";
import { arc, excessProgress, ticks, tracer } from "./gauge";

const c = (n: number, d?: number) => expect.closeTo(n, d);
describe("gauge", () => {
  it.each([[0.42, 779.1, 451.9, 1], [1.5, 779.1, 0, 5], [-0.5, 779.1, 779.1, 5]])(
    "arc(124, %s) clamps dashoffset",
    (pct, circ, offset, digits) => {
      const r = arc(124, pct);
      expect([r.circumference, r.dashoffset]).toEqual([c(circ, 1), c(pct < 0 ? r.circumference : offset, digits)]);
    },
  );
  it("excessProgress starts after target and caps at one extra lap", () => expect([
    excessProgress(70, 70), excessProgress(120, 70), excessProgress(210, 70), excessProgress(1000, 70), excessProgress(10, 0),
  ]).toEqual([0, c(50 / 70), 1, 1, 0]));
  it.each([[0, 150, 26], [0.25, 274, 150]])("tracer(150,150,124,%s) -> (%s,%s)", (pct, x, y) =>
    expect([tracer(150, 150, 124, pct).x, tracer(150, 150, 124, pct).y]).toEqual([c(x, 1), c(y, 1)]));
  const t = ticks(150, 150, 132, 146, 60);
  it("ticks returns 60 entries", () => expect(t).toHaveLength(60));
  it("ticks starts vertical at 12 o'clock", () => expect(t[0]).toEqual({ x1: 150, y1: 18, x2: 150, y2: 4 }));
});
