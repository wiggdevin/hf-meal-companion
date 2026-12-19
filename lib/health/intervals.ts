// Non-overlapping interval union preferring Watch-tagged samples; tracks which input indexes contributed.
export type Interval = { start: number; end: number; value: number; preferred: boolean };
type Range = { start: number; end: number };

function coveredWithin(claimed: Range[], start: number, end: number): number {
  return claimed.reduce((sum, c) => sum + Math.max(0, Math.min(c.end, end) - Math.max(c.start, start)), 0);
}

function claim(claimed: Range[], start: number, end: number): void {
  if (end <= start) return;
  let [lo, hi] = [start, end];
  for (let i = claimed.length - 1; i >= 0; i -= 1) {
    const c = claimed[i];
    if (c.start <= hi && lo <= c.end) { lo = Math.min(lo, c.start); hi = Math.max(hi, c.end); claimed.splice(i, 1); }
  }
  claimed.push({ start: lo, end: hi });
}

export function unionNonOverlappingDetail(intervals: Interval[]): { total: number; contributing: boolean[] } {
  const contributing = intervals.map(() => false);
  if (intervals.length === 0) return { total: 0, contributing };
  const ordered = intervals.map((interval, index) => ({ interval, index })).sort((a, b) =>
    a.interval.preferred !== b.interval.preferred ? (a.interval.preferred ? -1 : 1)
      : Math.min(a.interval.start, a.interval.end) - Math.min(b.interval.start, b.interval.end));
  const claimed: Range[] = [];
  const points = new Set<number>();
  let total = 0;
  for (const { interval, index } of ordered) {
    const [start, end] = [Math.min(interval.start, interval.end), Math.max(interval.start, interval.end)];
    const span = end - start;
    if (span === 0) {
      if (!points.has(start) && !claimed.some((c) => start >= c.start && start < c.end)) {
        points.add(start); total += interval.value; contributing[index] = true;
      }
      continue;
    }
    const uncovered = span - coveredWithin(claimed, start, end);
    if (uncovered > 0) contributing[index] = true;
    total += interval.value * (uncovered / span);
    claim(claimed, start, end);
  }
  return { total, contributing };
}

export const unionNonOverlapping = (intervals: Interval[]): number => unionNonOverlappingDetail(intervals).total;
