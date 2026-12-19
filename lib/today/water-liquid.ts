/** Water tile liquid geometry: fill fraction, clamped roll tilt, easing, SVG wave path and slosh. */
export const TILT_LIMIT_DEG = 15;
export const LEVEL_EMPTY = 0.07;
export const LEVEL_FULL = 0.84;
export type Wave = { amplitude: number; wavelength: number; phase: number };

export const fillFraction = (cups: number, goal: number) =>
  LEVEL_EMPTY + (goal > 0 && Number.isFinite(cups) ? Math.min(1, Math.max(0, cups / goal)) : 0) * (LEVEL_FULL - LEVEL_EMPTY);

export const clampTilt = (gamma: number | null | undefined) =>
  typeof gamma === "number" && Number.isFinite(gamma) ? Math.min(TILT_LIMIT_DEG, Math.max(-TILT_LIMIT_DEG, gamma)) : 0;

export const smoothToward = (current: number, target: number, dtSeconds: number, rate = 6) =>
  current + (target - current) * (1 - Math.exp(-rate * Math.max(0, dtSeconds)));

export const surfaceY = (x: number, width: number, baseY: number, tiltDeg: number, wave: Wave) =>
  baseY - (x - width / 2) * Math.tan((tiltDeg * Math.PI) / 180) + wave.amplitude * Math.sin(((2 * Math.PI) / Math.max(1, wave.wavelength)) * x + wave.phase);

export function liquidPath(width: number, height: number, baseY: number, tiltDeg: number, wave: Wave, samples = 24): string {
  const step = width / samples;
  const pts = Array.from({ length: samples + 1 }, (_, i) => {
    const x = i * step;
    const y = Math.min(height, Math.max(-height, surfaceY(x, width, baseY, tiltDeg, wave)));
    return `${i === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`;
  });
  return `${pts.join(" ")} L${width.toFixed(1)} ${height.toFixed(1)} L0 ${height.toFixed(1)} Z`;
}

export const sloshEnergy = (ageSeconds: number) => (ageSeconds >= 0 ? Math.exp(-ageSeconds * 1.8) : 0);
