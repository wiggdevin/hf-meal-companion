/** Pure cycle-aware least-squares weight slope for `exp-3.1.0`. */
import { lineAt, median, theilSen, type DayWeight } from "@/lib/expenditure-slope";
export const CYCLE_WINDOW_DAYS = 56;
export const CYCLE_MIN_SPAN_DAYS = 38;
export const CYCLE_MIN_WEIGH_DAYS = 16;
export const CYCLE_PERIODS: readonly number[] = Array.from({ length: 12 }, (_, i) => 24 + i);
export const CYCLE_MIN_AMPLITUDE_KG = 0.3;
export const CYCLE_MIN_BIC_GAIN = 10;
export const CYCLE_MIN_OUTLIER_KG = 0.5;
export const BREAK_EDGE_DAYS = 7;
export const MIN_STEP_KG = 0.7;
export const MIN_HALF_AMPLITUDE_SHARE = 0.5;
export const MAX_HALF_PHASE_RAD = Math.PI / 3;
export type CycleFit = {
  slopeKgPerDay: number; seasonalAt: (day: number) => number; trendKg: number;
  periodDays: number | null; amplitudeKg: number; points: number; stepDay: number | null;
};
function leastSquares(
  points: readonly DayWeight[], cols: readonly ((day: number) => number)[],
): { beta: number[]; rss: number } | null {
  const k = cols.length;
  const xtx = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const xty = new Array<number>(k).fill(0);
  for (const p of points) {
    const row = cols.map((col) => col(p.day));
    for (let i = 0; i < k; i += 1) {
      xty[i] += row[i] * p.kg;
      for (let j = 0; j < k; j += 1) xtx[i][j] += row[i] * row[j];
    }
  }
  const m = xtx.map((row, i) => [...row, xty[i]]);
  for (let c = 0; c < k; c += 1) {
    let pivot = c;
    for (let r = c + 1; r < k; r += 1) if (Math.abs(m[r][c]) > Math.abs(m[pivot][c])) pivot = r;
    if (Math.abs(m[pivot][c]) < 1e-9) return null;
    [m[c], m[pivot]] = [m[pivot], m[c]];
    for (let r = 0; r < k; r += 1) {
      if (r === c) continue;
      const f = m[r][c] / m[c][c];
      for (let j = c; j <= k; j += 1) m[r][j] -= f * m[c][j];
    }
  }
  const beta = m.map((row, i) => row[k] / row[i]);
  let rss = 0;
  for (const p of points) rss += (p.kg - cols.reduce((s, col, i) => s + beta[i] * col(p.day), 0)) ** 2;
  return { beta, rss };
}
const bic = (rss: number, n: number, k: number) => n * Math.log(Math.max(rss, 1e-12) / n) + k * Math.log(n);
function repeats(points: readonly DayWeight[], w: number, beta: number[], amplitude: number): boolean {
  const residual = points.map((p) => ({ day: p.day, kg: p.kg - beta[0] - beta[1] * p.day }));
  const middle = (residual[0].day + residual[residual.length - 1].day) / 2;
  const phases: number[] = [];
  for (const half of [residual.filter((p) => p.day < middle), residual.filter((p) => p.day >= middle)]) {
    if (half.length < 6) return false;
    const fit = leastSquares(half, [() => 1, (d) => Math.sin(w * d), (d) => Math.cos(w * d)]);
    if (!fit || Math.hypot(fit.beta[1], fit.beta[2]) < MIN_HALF_AMPLITUDE_SHARE * amplitude) return false;
    phases.push(Math.atan2(fit.beta[2], fit.beta[1]));
  }
  return Math.abs(Math.atan2(Math.sin(phases[0] - phases[1]), Math.cos(phases[0] - phases[1]))) <= MAX_HALF_PHASE_RAD;
}
export function cycleAwareSlope(points: readonly DayWeight[], atDay: number): CycleFit | null {
  if (points.length < CYCLE_MIN_WEIGH_DAYS || points[points.length - 1].day - points[0].day < CYCLE_MIN_SPAN_DAYS) return null;
  const robust = theilSen(points);
  if (!robust) return null;
  const residuals = points.map((p) => p.kg - lineAt(robust, p.day));
  const med = median(residuals);
  const cutoff = Math.max(CYCLE_MIN_OUTLIER_KG, 3 * median(residuals.map((r) => Math.abs(r - med))) * 1.4826);
  const kept = points.filter((_, i) => Math.abs(residuals[i]) <= cutoff);
  if (kept.length < CYCLE_MIN_WEIGH_DAYS) return null;
  const t0 = kept[0].day;
  const shifted = kept.map((p) => ({ day: p.day - t0, kg: p.kg }));
  const line = leastSquares(shifted, [() => 1, (d) => d]);
  if (!line) return null;
  let best: { beta: number[]; rss: number; period: number } | null = null;
  for (const period of CYCLE_PERIODS) {
    const w = (2 * Math.PI) / period;
    const fit = leastSquares(shifted, [() => 1, (d) => d, (d) => Math.sin(w * d), (d) => Math.cos(w * d)]);
    if (fit && (!best || fit.rss < best.rss)) best = { ...fit, period };
  }
  const n = shifted.length;
  const plain: CycleFit = {
    slopeKgPerDay: line.beta[1], seasonalAt: () => 0,
    trendKg: line.beta[0] + line.beta[1] * (atDay - t0), periodDays: null, amplitudeKg: 0, points: n, stepDay: null,
  };
  if (!best) return plain;
  const amplitude = Math.hypot(best.beta[2], best.beta[3]);
  const cycleBic = bic(best.rss, n, 5);
  if (amplitude < CYCLE_MIN_AMPLITUDE_KG || bic(line.rss, n, 2) - cycleBic < CYCLE_MIN_BIC_GAIN) return plain;
  const lastDay = shifted[shifted.length - 1].day;
  let breakBic = Infinity;
  for (let tau = BREAK_EDGE_DAYS; tau <= lastDay - BREAK_EDGE_DAYS; tau += 1) {
    for (const col of [(d: number) => (d >= tau ? 1 : 0), (d: number) => Math.max(0, d - tau)]) {
      const fit = leastSquares(shifted, [() => 1, (d) => d, col]);
      if (fit) breakBic = Math.min(breakBic, bic(fit.rss, n, 4));
    }
  }
  const w = (2 * Math.PI) / best.period;
  if (breakBic - cycleBic < CYCLE_MIN_BIC_GAIN || !repeats(shifted, w, best.beta, amplitude)) return plain;
  let joint: { beta: number[]; rss: number; tau: number } | null = null;
  for (let tau = BREAK_EDGE_DAYS; tau <= lastDay - BREAK_EDGE_DAYS; tau += 1) {
    const fit = leastSquares(shifted, [() => 1, (d) => d, (d) => Math.sin(w * d), (d) => Math.cos(w * d), (d) => (d >= tau ? 1 : 0)]);
    if (fit && (!joint || fit.rss < joint.rss)) joint = { ...fit, tau };
  }
  const stepped = joint !== null && cycleBic - bic(joint.rss, n, 7) >= CYCLE_MIN_BIC_GAIN && Math.abs(joint.beta[4]) >= MIN_STEP_KG;
  const [a0, slope, c, d] = stepped && joint ? joint.beta : best.beta;
  return {
    slopeKgPerDay: slope,
    seasonalAt: (day: number) => c * Math.sin(w * (day - t0)) + d * Math.cos(w * (day - t0)),
    trendKg: a0 + slope * (atDay - t0) + (stepped && joint ? joint.beta[4] : 0),
    periodDays: best.period, amplitudeKg: Math.hypot(c, d), points: n,
    stepDay: stepped && joint ? t0 + joint.tau : null,
  };
}
