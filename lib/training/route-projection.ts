// Pure, coordinate-free SVG path projection with cosine-latitude aspect ratio and antimeridian unwrapping.
export type TracePoint = { lat: number; lon: number };
export const [TRACE_WIDTH, TRACE_HEIGHT, TRACE_PAD] = [320, 180, 16];

const RAD_PER_DEG = Math.PI / 180;
const round2 = (n: number) => Math.round(n * 100) / 100;
export function wrapDeltaLon(lon: number, originLon: number): number {
  let d = lon - originLon;
  while (d > 180) d -= 360;
  while (d <= -180) d += 360;
  return d;
}

export function projectTraceSegments(segments: readonly (readonly TracePoint[])[], width = TRACE_WIDTH, height = TRACE_HEIGHT, pad = TRACE_PAD): string[] {
  const usable = segments.map((s) => s.filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon))).filter((s) => s.length >= 2);
  if (usable.length === 0) return [];
  const all = usable.flat();
  const originLon = all[0].lon;
  const cosLat = Math.max(0.01, Math.cos((all.reduce((s, p) => s + p.lat, 0) / all.length) * RAD_PER_DEG));

  let [minX, maxX, minY, maxY] = [Infinity, -Infinity, Infinity, -Infinity];
  const projected = usable.map((seg) => seg.map((p) => {
    const [x, y] = [wrapDeltaLon(p.lon, originLon) * cosLat, p.lat];
    minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    return { x, y };
  }));
  const [innerW, innerH, spanX, spanY] = [Math.max(1, width - pad * 2), Math.max(1, height - pad * 2), maxX - minX, maxY - minY];
  const scale = spanX === 0 && spanY === 0 ? 0 : spanX === 0 ? innerH / spanY : spanY === 0 ? innerW / spanX : Math.min(innerW / spanX, innerH / spanY);
  const [offX, offY] = [pad + (innerW - spanX * scale) / 2, pad + (innerH - spanY * scale) / 2];
  const mapPoint = (p: { x: number; y: number }) =>
    scale === 0 ? { x: round2(width / 2), y: round2(height / 2) } : { x: round2(offX + (p.x - minX) * scale), y: round2(offY + (maxY - p.y) * scale) };

  return projected.map((seg) => seg.map((p, i) => { const m = mapPoint(p); return `${i === 0 ? "M" : "L"}${m.x} ${m.y}`; }).join(" "));
}
