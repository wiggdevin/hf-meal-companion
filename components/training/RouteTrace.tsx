/**
 * Local-only SVG trace of a workout route. Draws one `<path>` stroke per recorded segment so a pause
 * breaks the line rather than bridging across it. Fits all segments proportionally inside the viewBox
 * with no map tiles, no network calls, and no raw latitude/longitude numbers in text or markup.
 */

export type RoutePoint = { lat: number; lon: number };

export type RouteTraceProps = {
  segments: readonly (readonly RoutePoint[])[];
  /** Accessible description of the route (must not include coordinates). */
  label?: string;
  /** Layout only: never colour. */
  className?: string;
};

export const ROUTE_TRACE_WIDTH = 320;
export const ROUTE_TRACE_HEIGHT = 180;
export const ROUTE_TRACE_PAD = 16;

const round2 = (n: number): number => Math.round(n * 100) / 100;

function unwrapLon(lon: number, origin: number): number {
  let delta = lon - origin;
  if (delta > 180) delta -= 360;
  else if (delta < -180) delta += 360;
  return delta;
}

/**
 * Project latitude/longitude segments into fitted SVG path strings (one `M ... L ...` string per
 * segment with at least two finite points). Preserves aspect ratio using cosine-latitude scaling.
 */
export function projectRouteSegments(
  segments: readonly (readonly RoutePoint[])[],
  width = ROUTE_TRACE_WIDTH,
  height = ROUTE_TRACE_HEIGHT,
  pad = ROUTE_TRACE_PAD,
): string[] {
  const usable = segments
    .map((segment) => segment.filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon)))
    .filter((segment) => segment.length >= 2);
  if (usable.length === 0) return [];

  const allPoints = usable.flat();
  const originLon = allPoints[0].lon;
  const meanLat = allPoints.reduce((sum, p) => sum + p.lat, 0) / allPoints.length;
  const cosLat = Math.max(0.01, Math.cos((meanLat * Math.PI) / 180));

  const projected = usable.map((segment) =>
    segment.map((p) => ({
      x: unwrapLon(p.lon, originLon) * cosLat,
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

export default function RouteTrace({ segments, label, className = "" }: RouteTraceProps) {
  const paths = projectRouteSegments(segments);
  const accessibleLabel = label ?? (
    paths.length === 0
      ? "Empty route trace"
      : `Route trace, ${paths.length} ${paths.length === 1 ? "segment" : "segments"}`
  );

  return (
    <svg
      viewBox={`0 0 ${ROUTE_TRACE_WIDTH} ${ROUTE_TRACE_HEIGHT}`}
      role="img"
      aria-label={accessibleLabel}
      className={`block h-auto w-full text-charcoal ${className}`.trim()}
      fill="none"
    >
      {paths.map((d, index) => (
        <path
          key={index}
          data-segment={index}
          d={d}
          fill="none"
          stroke="currentColor"
          strokeWidth={2.5}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
    </svg>
  );
}
