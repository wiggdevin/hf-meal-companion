/**
 * Pure, coordinate-free SVG path projection for route segments.
 * Preserves aspect ratio using cosine-latitude scaling and unwraps longitudes across the
 * antimeridian. Fits all usable segments proportionally inside the configured viewBox.
 */

export type TracePoint = { lat: number; lon: number };

export const TRACE_WIDTH = 320;
export const TRACE_HEIGHT = 180;
export const TRACE_PAD = 16;

const RAD_PER_DEG = Math.PI / 180;
const round2 = (n: number): number => Math.round(n * 100) / 100;

function wrapDeltaLon(lon: number, originLon: number): number {
  let delta = lon - originLon;
  while (delta > 180) delta -= 360;
  while (delta <= -180) delta += 360;
  return delta;
}

/**
 * Project latitude/longitude segments into fitted SVG path strings (one `M ... L ...` string per
 * segment with at least two finite points). Preserves aspect ratio using cosine-latitude scaling.
 */
export function projectTraceSegments(
  segments: readonly (readonly TracePoint[])[],
  width = TRACE_WIDTH,
  height = TRACE_HEIGHT,
  pad = TRACE_PAD,
): string[] {
  const usable = segments
    .map((segment) => segment.filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon)))
    .filter((segment) => segment.length >= 2);
  if (usable.length === 0) return [];

  const allPoints = usable.flat();
  const originLon = allPoints[0].lon;
  const meanLat = allPoints.reduce((sum, p) => sum + p.lat, 0) / allPoints.length;
  const cosLat = Math.max(0.01, Math.cos(meanLat * RAD_PER_DEG));

  const projected = usable.map((segment) =>
    segment.map((p) => ({
      x: wrapDeltaLon(p.lon, originLon) * cosLat,
      y: p.lat,
    })),
  );

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const segment of projected) {
    for (const p of segment) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
  }

  const innerW = Math.max(1, width - pad * 2);
  const innerH = Math.max(1, height - pad * 2);
  const spanX = maxX - minX;
  const spanY = maxY - minY;

  const mapPoint = (p: { x: number; y: number }): { x: number; y: number } => {
    if (spanX === 0 && spanY === 0) {
      return { x: round2(width / 2), y: round2(height / 2) };
    }
    const scale = spanX === 0
      ? innerH / spanY
      : spanY === 0
        ? innerW / spanX
        : Math.min(innerW / spanX, innerH / spanY);
    const offsetX = pad + (innerW - spanX * scale) / 2;
    const offsetY = pad + (innerH - spanY * scale) / 2;
    return {
      x: round2(offsetX + (p.x - minX) * scale),
      y: round2(offsetY + (maxY - p.y) * scale),
    };
  };

  return projected.map((segment) =>
    segment
      .map((p, index) => {
        const mapped = mapPoint(p);
        return `${index === 0 ? "M" : "L"}${mapped.x} ${mapped.y}`;
      })
      .join(" "),
  );
}
