/** Shared 350 × 420 coordinate space for PondScene and PondWater. */
export const BOX = { w: 350, h: 420 } as const;
export const HORIZON = 226;
export const RAINBOW = { cx: 214, cy: HORIZON, radii: [128, 116, 104, 92], band: 8 } as const;
export type Band = "kcal" | "protein" | "carbs" | "fat";
export const BANDS: readonly Band[] = ["kcal", "protein", "carbs", "fat"];
export const MACRO_BANDS: readonly Band[] = ["protein", "carbs", "fat"];
export const SPRITE = { x: -50, y: 83, w: 327, h: 340 } as const;
const ROD_TIP = { fishing: [0.9797, 0.206], cast: [0.0188, 0.0135], catch: [0.8641, 0.0316] } as const;
export const LURE = { x: 256, y: 300 } as const;
export const KEY = { x: 186, y: 246, w: 148 } as const;
export const CLOUDS = [
  { src: "/pet/scene/cloud-1.webp", x: 14, y: 34, w: 74, drift: 18, period: 36 },
  { src: "/pet/scene/cloud-2.webp", x: 246, y: 70, w: 86, drift: -14, period: 49 },
] as const;

export function rainbowHit(count: number) {
  const outer = RAINBOW.radii[0] + RAINBOW.band;
  const inner = Math.min(RAINBOW.radii[count - 1] - RAINBOW.band, outer - 60);
  const left = RAINBOW.cx - outer, top = RAINBOW.cy - outer, w = outer * 2, h = outer;
  const pt = (r: number, t: number) =>
    `${((RAINBOW.cx + r * Math.cos(t) - left) / w * 100).toFixed(2)}% ${((RAINBOW.cy - r * Math.sin(t) - top) / h * 100).toFixed(2)}%`;
  const steps = 24;
  const outerArc = Array.from({ length: steps + 1 }, (_, i) => pt(outer, Math.PI - (Math.PI * i) / steps));
  const innerArc = Array.from({ length: steps + 1 }, (_, i) => pt(inner, (Math.PI * i) / steps));
  return { left, top, w, h, clip: `polygon(${[...outerArc, ...innerArc].join(", ")})` };
}

export const rodTip = (pose: keyof typeof ROD_TIP) =>
  ({ x: SPRITE.x + ROD_TIP[pose][0] * SPRITE.w, y: SPRITE.y + ROD_TIP[pose][1] * SPRITE.h });
export const bandPath = (r: number) =>
  `M ${RAINBOW.cx - r} ${RAINBOW.cy} A ${r} ${r} 0 0 1 ${RAINBOW.cx + r} ${RAINBOW.cy}`;
export const bandShare = (consumed: number, target: number) =>
  !(target > 0) || !Number.isFinite(consumed) ? 0 : Math.max(0, Math.min(1, consumed / target));
export function linePath(tip: { x: number; y: number }, lure: { x: number; y: number }, slack = 1): string {
  const mx = (tip.x + lure.x) / 2, my = Math.max(tip.y, lure.y) + 14 * slack;
  return `M ${tip.x.toFixed(1)} ${tip.y.toFixed(1)} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${lure.x.toFixed(1)} ${lure.y.toFixed(1)}`;
}
export function castFlight(from: { x: number; y: number }, to: { x: number; y: number }, t: number) {
  const peak = { x: (from.x + to.x) / 2 - 10, y: Math.min(from.y, to.y) - 70 }, u = 1 - t;
  return { x: u * u * from.x + 2 * u * t * peak.x + t * t * to.x, y: u * u * from.y + 2 * u * t * peak.y + t * t * to.y };
}

export const PERSPECTIVE = { d0: 0.09, zCap: 4.2 } as const;
export function groundFromBox(x: number, y: number): { gx: number; gz: number } | null {
  const d = (y - HORIZON) / (BOX.h - HORIZON);
  if (d <= 0) return null;
  const z = 1 / (d + PERSPECTIVE.d0), zMin = 1 / (1 + PERSPECTIVE.d0);
  const gz = (z - zMin) / (PERSPECTIVE.zCap - zMin);
  const gx = 0.5 + (x / BOX.w - 0.5) * (z / PERSPECTIVE.zCap);
  return gz < 0 || gz > 1 || gx < 0 || gx > 1 ? null : { gx, gz };
}
