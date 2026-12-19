function clampPct(pct: number): number {
  if (pct < 0) return 0;
  if (pct > 1) return 1;
  return pct;
}
function pointOnCircle(cx: number, cy: number, r: number, pct: number): { x: number; y: number } {
  const angle = pct * 2 * Math.PI;
  return {
    x: cx + r * Math.sin(angle),
    y: cy - r * Math.cos(angle),
  };
}
export function arc(r: number, pct: number): { circumference: number; dashoffset: number } {
  const circumference = 2 * Math.PI * r;
  const dashoffset = circumference * (1 - clampPct(pct));
  return { circumference, dashoffset };
}
export function excessProgress(consumed: number, target: number): number {
  if (target <= 0 || !Number.isFinite(consumed) || !Number.isFinite(target)) return 0;
  return clampPct(consumed / target - 1);
}
export function tracer(cx: number, cy: number, r: number, pct: number): { x: number; y: number } {
  return pointOnCircle(cx, cy, r, clampPct(pct));
}
export function ticks(
  cx: number,
  cy: number,
  rIn: number,
  rOut: number,
  n: number,
): Array<{ x1: number; y1: number; x2: number; y2: number }> {
  const result: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
  for (let i = 0; i < n; i++) {
    const pct = i / n;
    const inner = pointOnCircle(cx, cy, rIn, pct);
    const outer = pointOnCircle(cx, cy, rOut, pct);
    result.push({ x1: inner.x, y1: inner.y, x2: outer.x, y2: outer.y });
  }
  return result;
}
