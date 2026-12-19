/** One-piece SVG silhouette for the paper ask pill and its rising attach tab. Pure, no DOM. */
export const RISE = 30;
export const FLANK = 40;
export const TAB_GLYPH = 22;
export const TAB_SHARE = 52;
export const PILL_HEIGHT = 56;

export type TabGeometry = { width: number; height: number; rise: number; spread: number; plateau: number };

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const n = (value: number) => Number(value.toFixed(2));

export const plateauWidth = (count: number) => Math.max(1, count) * TAB_SHARE;
export const tabLeftOffset = (height: number) => height / 2 + FLANK;
export function tabBox(height: number, count: number) {
  const plateau = plateauWidth(count);
  return { left: tabLeftOffset(height) - FLANK / 2, top: -RISE, width: plateau + FLANK, height: RISE };
}

function tabEdge({ width, height, rise, spread, plateau }: TabGeometry) {
  const r = height / 2, h = Math.max(0, rise), s = clamp(spread, 0, 1);
  const centre = tabLeftOffset(height) + plateau / 2;
  const top = plateau * (0.35 + 0.65 * s), flank = FLANK * (0.6 + 0.4 * s);
  const a = centre - top / 2, b = centre + top / 2;
  const start = Math.max(r, a - flank), end = Math.min(width - r, b + flank);
  const kl = Math.max(0, a - start) * 0.55, kr = Math.max(0, end - b) * 0.55;
  return {
    start, end,
    commands: [
      `C${n(start + kl)} 0 ${n(a - kl)} ${n(-h)} ${n(a)} ${n(-h)}`,
      `L${n(b)} ${n(-h)}`,
      `C${n(b + kr)} ${n(-h)} ${n(end - kr)} 0 ${n(end)} 0`,
    ],
  };
}

export function tabPath(geometry: TabGeometry): string {
  const { width, height } = geometry, r = height / 2;
  const { start, commands } = tabEdge(geometry);
  return [`M${n(r)} 0`, `L${n(start)} 0`, ...commands, `L${n(width - r)} 0`,
    `A${n(r)} ${n(r)} 0 0 1 ${n(width - r)} ${n(height)}`, `L${n(r)} ${n(height)}`,
    `A${n(r)} ${n(r)} 0 0 1 ${n(r)} 0`, "Z"].join(" ");
}

export function tabRegionPath(geometry: TabGeometry): string {
  const { start, commands } = tabEdge(geometry);
  return [`M${n(start)} 0`, ...commands, "Z"].join(" ");
}
