/** Pure SVG chart geometry helpers; nulls stay gaps, never zeros. */
export type Box = { width: number; height: number; top: number; bottom: number; left: number; right: number };
export type Bar = { index: number; x: number; y: number; width: number; height: number };
export const round = (n: number): number => Math.round(n * 10) / 10;
export const plotBox = (
  width: number, height: number, pad: { top?: number; bottom?: number; left?: number; right?: number } = {},
): Box => ({ width, height, top: pad.top ?? 0, bottom: height - (pad.bottom ?? 0), left: pad.left ?? 0, right: width - (pad.right ?? 0) });
export function niceCeil(values: readonly (number | null | undefined)[]): number | null {
  const finite = values.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  if (!finite.length) return null;
  const max = Math.max(...finite);
  if (max <= 0) return 1;
  const mag = 10 ** Math.floor(Math.log10(max));
  return ([1, 2, 2.5, 5, 10].find((step) => step * mag >= max) ?? 10) * mag;
}
export const yOf = (value: number, min: number, max: number, box: Box): number =>
  box.bottom - Math.max(0, Math.min(1, (value - min) / (max - min || 1))) * (box.bottom - box.top);
export function columns(n: number, box: Box): { x: number; width: number; cx: number }[] {
  const width = n > 0 ? (box.right - box.left) / n : 0;
  return Array.from({ length: n }, (_, i) => ({ x: box.left + i * width, width, cx: box.left + i * width + width / 2 }));
}
export function bars(
  values: readonly (number | null)[], box: Box, max: number, opts: { fill?: number; maxWidth?: number } = {},
): Bar[] {
  const cols = columns(values.length, box);
  const fill = opts.fill ?? 0.6;
  return values.flatMap((value, index) => {
    if (value === null || !Number.isFinite(value)) return [];
    const col = cols[index];
    const width = Math.min(col.width * fill, opts.maxWidth ?? Infinity);
    const y = yOf(Math.max(0, value), 0, max, box);
    return [{ index, x: col.cx - width / 2, y, width, height: box.bottom - y }];
  });
}
export function runs(values: readonly (number | null)[], maxGap: number): [number, number][][] {
  const out: [number, number][][] = [];
  let current: [number, number][] = [];
  let last = -Infinity;
  values.forEach((value, index) => {
    if (value === null || !Number.isFinite(value)) return;
    if (index - last - 1 > maxGap && current.length) { out.push(current); current = []; }
    current.push([index, value]);
    last = index;
  });
  if (current.length) out.push(current);
  return out;
}
export function linePaths(values: readonly (number | null)[], box: Box, min: number, max: number, maxGap: number): string[] {
  const cols = columns(values.length, box);
  return runs(values, maxGap).filter((r) => r.length > 1)
    .map((r) => r.map(([idx, v], i) => `${i === 0 ? "M" : "L"}${round(cols[idx].cx)} ${round(yOf(v, min, max, box))}`).join(" "));
}
export function paddedRange(values: readonly (number | null)[], pad = 0.15): [number, number] | null {
  const finite = values.filter((v): v is number => v !== null && Number.isFinite(v));
  if (!finite.length) return null;
  const lo = Math.min(...finite);
  const hi = Math.max(...finite);
  const room = Math.max((hi - lo) * pad, 1);
  return [Math.floor(lo - room), Math.ceil(hi + room)];
}
export function barPath(bar: Bar, r = 4): string {
  if (bar.height <= 0 || bar.width <= 0) return "";
  const rr = Math.min(r, bar.width / 2, bar.height);
  const { x, y, width: w, height: h } = bar;
  return `M${round(x)} ${round(y + h)} V${round(y + rr)} Q${round(x)} ${round(y)} ${round(x + rr)} ${round(y)} H${round(x + w - rr)} Q${round(x + w)} ${round(y)} ${round(x + w)} ${round(y + rr)} V${round(y + h)} Z`;
}
