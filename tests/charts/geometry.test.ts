import { expect, it } from "vitest";
import { barPath, bars, columns, linePaths, niceCeil, paddedRange, plotBox, runs, yOf } from "@/lib/charts/geometry";

it("computes chart geometry scales, columns, clamping, bars, gaps, and padded ranges", () => {
  const box = plotBox(320, 160, { top: 8, bottom: 28 });
  const cols = columns(7, box);
  const drawn = bars([1000, null, 0, 2000], box, 2000);
  expect([niceCeil([1840, 2000]), niceCeil([2100, null]), niceCeil([null, undefined])]).toEqual([2000, 2500, null]);
  expect([cols.length, cols[0].x]).toEqual([7, 0]);
  expect(cols[6].x + cols[6].width).toBeCloseTo(320);
  expect([yOf(5000, 0, 2000, box), yOf(-10, 0, 2000, box)]).toEqual([box.top, box.bottom]);
  expect([paddedRange([70, 72]), paddedRange([null])]).toEqual([[69, 73], null]);
  expect([drawn.map((b) => b.index), drawn.find((b) => b.index === 2)?.height, drawn.find((b) => b.index === 3)?.y])
    .toEqual([[0, 2, 3], 0, box.top]);
  expect([barPath(drawn.find((b) => b.index === 2)!), /^M.* Z$/.test(barPath(drawn[0]))]).toEqual(["", true]);
  expect(runs([1, null, null, 2, null, null, null, null, 3], 3)).toEqual([[[0, 1], [3, 2]], [[8, 3]]]);
  expect(linePaths([70, null, 71, null, null, null, null, 72], box, 60, 80, 3)).toHaveLength(1);
});
