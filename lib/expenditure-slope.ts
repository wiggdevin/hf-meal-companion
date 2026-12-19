export type DayWeight = { day: number; kg: number };
export type RobustLine = { slopeKgPerDay: number; interceptKg: number; points: number; spanDays: number };
export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}
export function theilSen(points: readonly DayWeight[]): RobustLine | null {
  const byDay = new Map<number, number>();
  for (const point of points) if (Number.isFinite(point.day) && Number.isFinite(point.kg)) byDay.set(point.day, point.kg);
  const rows = [...byDay.entries()].sort((a, b) => a[0] - b[0]);
  if (rows.length < 2) return null;
  const slopes: number[] = [];
  for (let i = 0; i < rows.length; i += 1) {
    for (let j = i + 1; j < rows.length; j += 1) slopes.push((rows[j][1] - rows[i][1]) / (rows[j][0] - rows[i][0]));
  }
  const slopeKgPerDay = median(slopes);
  return {
    slopeKgPerDay, interceptKg: median(rows.map(([day, kg]) => kg - slopeKgPerDay * day)),
    points: rows.length, spanDays: rows[rows.length - 1][0] - rows[0][0],
  };
}
export const lineAt = (line: RobustLine, day: number): number => line.interceptKg + line.slopeKgPerDay * day;
