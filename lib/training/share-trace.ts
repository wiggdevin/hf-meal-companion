// Pure derivation of a share-safe, origin-centered route trace (suppresses <1000m, clips 250m ends & disks).
import { wrapDeltaLon, type TracePoint } from "./route-projection";
export {
  TRACE_HEIGHT as SHARE_TRACE_HEIGHT, TRACE_PAD as SHARE_TRACE_PAD,
  TRACE_WIDTH as SHARE_TRACE_WIDTH, projectTraceSegments as projectShareTrace,
} from "./route-projection";

export type SharePoint = TracePoint;
export type ShareTrackInput = { segments: readonly (readonly SharePoint[])[] };

const EARTH_RADIUS_M = 6_371_000;
const RAD_PER_DEG = Math.PI / 180;
const METERS_PER_DEG = EARTH_RADIUS_M * RAD_PER_DEG;
const [MIN_MOVING_DISTANCE_M, HIDE_DISTANCE_M, MAX_ABS_LAT, MAX_LON_SPAN_DEG, MAX_SPAN_M, MIN_SUBEDGE_M] =
  [1_000, 250, 80, 45, 500_000, 1e-3];
const GOLDEN_RATIO = (Math.sqrt(5) - 1) / 2;
type Interval = readonly [number, number];

export function distanceMeters(a: SharePoint, b: SharePoint): number {
  const h = Math.sin(((b.lat - a.lat) * RAD_PER_DEG) / 2) ** 2
    + Math.cos(a.lat * RAD_PER_DEG) * Math.cos(b.lat * RAD_PER_DEG) * Math.sin(((b.lon - a.lon) * RAD_PER_DEG) / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(Math.min(1, h)));
}

export function trackDistanceMeters(track: ShareTrackInput): number {
  let distance = 0;
  for (const segment of track.segments) for (let i = 1; i < segment.length; i++) distance += distanceMeters(segment[i - 1], segment[i]);
  return distance;
}

const clamp01 = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t);
const wrapLon = (lon: number) => {
  const w = ((((lon + 180) % 360) + 360) % 360) - 180;
  return w === -180 && lon > 0 ? 180 : w;
};
const lerpGeo = (a: SharePoint, b: SharePoint, t: number): SharePoint =>
  ({ lat: a.lat + t * (b.lat - a.lat), lon: wrapLon(a.lon + t * wrapDeltaLon(b.lon, a.lon)) });
const isValidCoordinate = (p: SharePoint) => Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180;
const normZero = (n: number) => (n === 0 ? 0 : n);

function bisectBoundary(distAt: (t: number) => number, outInit: number, inInit: number, radiusM: number): number {
  let [outT, inT] = [outInit, inInit];
  for (let i = 0; i < 56; i++) {
    const mid = (outT + inT) / 2;
    if (distAt(mid) < radiusM) inT = mid;
    else outT = mid;
  }
  return outT;
}

/** Parameter interval [t1, t2] where chord a->b enters strictly inside `radiusM` of `center`. */
function excludedDiskInterval(a: SharePoint, b: SharePoint, center: SharePoint, radiusM: number): Interval | null {
  const cosC = Math.cos(center.lat * RAD_PER_DEG);
  const [ax, ay] = [wrapDeltaLon(a.lon, center.lon) * METERS_PER_DEG * cosC, (a.lat - center.lat) * METERS_PER_DEG];
  const [dx, dy] = [wrapDeltaLon(b.lon, center.lon) * METERS_PER_DEG * cosC - ax, (b.lat - center.lat) * METERS_PER_DEG - ay];
  const qa = dx * dx + dy * dy;
  const [dA, dB] = [distanceMeters(a, center), distanceMeters(b, center)];
  if (qa === 0) return dA < radiusM ? [0, 1] : null;

  const tPlanar = clamp01(-(ax * dx + ay * dy) / qa);
  const [px, py] = [ax + tPlanar * dx, ay + tPlanar * dy];
  const guard = radiusM * 1.05;
  if (px * px + py * py > guard * guard && dA >= guard && dB >= guard) return null;

  const distAt = (t: number) => distanceMeters(lerpGeo(a, b, t), center);
  let [lo, hi] = [0, 1];
  let [x1, x2] = [hi - GOLDEN_RATIO * (hi - lo), lo + GOLDEN_RATIO * (hi - lo)];
  let [f1, f2] = [distAt(x1), distAt(x2)];
  for (let i = 0; i < 60; i++) {
    if (f1 < f2) { [hi, x2, f2] = [x2, x1, f1]; x1 = hi - GOLDEN_RATIO * (hi - lo); f1 = distAt(x1); }
    else { [lo, x1, f1] = [x1, x2, f2]; x2 = lo + GOLDEN_RATIO * (hi - lo); f2 = distAt(x2); }
  }
  let bestT = (lo + hi) / 2;
  let bestDist = distAt(bestT);
  if (dA < bestDist) { bestT = 0; bestDist = dA; }
  if (dB < bestDist) { bestT = 1; bestDist = dB; }
  if (bestDist >= radiusM) return null;

  const t1 = dA >= radiusM ? bisectBoundary(distAt, 0, bestT, radiusM) : 0;
  const t2 = dB >= radiusM ? bisectBoundary(distAt, 1, bestT, radiusM) : 1;
  return t2 > t1 ? [t1, t2] : null;
}

function subtractInterval(intervals: readonly Interval[], cut: Interval | null): Interval[] {
  if (!cut || cut[1] <= cut[0]) return [...intervals];
  const [c0, c1] = cut;
  const next: Interval[] = [];
  for (const [a, b] of intervals) {
    if (c1 <= a || c0 >= b) next.push([a, b]);
    else { if (c0 > a) next.push([a, c0]); if (c1 < b) next.push([c1, b]); }
  }
  return next;
}

export function shareTrace(track: ShareTrackInput): SharePoint[][] {
  if (!track || !Array.isArray(track.segments) || track.segments.length === 0) return [];
  let startPoint: SharePoint | null = null;
  let endPoint: SharePoint | null = null;
  let [minLat, maxLat, minULon, maxULon, totalDist] = [Infinity, -Infinity, Infinity, -Infinity, 0];

  for (const segment of track.segments) {
    if (!Array.isArray(segment)) return [];
    for (let i = 0; i < segment.length; i++) {
      const raw = segment[i];
      if (!raw || !isValidCoordinate(raw) || Math.abs(raw.lat) > MAX_ABS_LAT) return [];
      const pt: SharePoint = { lat: raw.lat, lon: raw.lon };
      startPoint ??= pt;
      endPoint = pt;
      minLat = Math.min(minLat, pt.lat);
      maxLat = Math.max(maxLat, pt.lat);
      const uLon = wrapDeltaLon(pt.lon, startPoint.lon);
      minULon = Math.min(minULon, uLon);
      maxULon = Math.max(maxULon, uLon);
      if (i > 0) {
        const prev = segment[i - 1];
        if (Math.abs(wrapDeltaLon(pt.lon, prev.lon)) > MAX_LON_SPAN_DEG) return [];
        const step = distanceMeters(prev, pt);
        if (!Number.isFinite(step)) return [];
        totalDist += step;
      }
    }
  }
  if (!startPoint || !endPoint || totalDist < MIN_MOVING_DISTANCE_M) return [];

  const trackCos = Math.cos(((minLat + maxLat) / 2) * RAD_PER_DEG);
  if (maxULon - minULon > MAX_LON_SPAN_DEG || (maxLat - minLat) * METERS_PER_DEG > MAX_SPAN_M || (maxULon - minULon) * METERS_PER_DEG * trackCos > MAX_SPAN_M) {
    return [];
  }

  const maxKeepDist = totalDist - HIDE_DISTANCE_M;
  const kept: SharePoint[][] = [];
  let travelled = 0;
  for (const segment of track.segments) {
    let stroke: SharePoint[] = [];
    const flush = () => { if (stroke.length >= 2) kept.push(stroke); stroke = []; };
    for (let i = 1; i < segment.length; i++) {
      const a: SharePoint = { lat: segment[i - 1].lat, lon: segment[i - 1].lon };
      const b: SharePoint = { lat: segment[i].lat, lon: segment[i].lon };
      const edgeLen = distanceMeters(a, b);
      const s0 = travelled;
      travelled += edgeLen;
      if (edgeLen === 0) continue;
      const [tMin, tMax] = [Math.max(0, (HIDE_DISTANCE_M - s0) / edgeLen), Math.min(1, (maxKeepDist - s0) / edgeLen)];
      if (tMin >= tMax) { flush(); continue; }

      let intervals = subtractInterval([[tMin, tMax]], excludedDiskInterval(a, b, startPoint, HIDE_DISTANCE_M));
      if (intervals.length > 0) intervals = subtractInterval(intervals, excludedDiskInterval(a, b, endPoint, HIDE_DISTANCE_M));
      const valid = intervals.filter(([lo, hi]) => (hi - lo) * edgeLen >= MIN_SUBEDGE_M);
      if (valid.length === 0) { flush(); continue; }

      for (const [lo, hi] of valid) {
        const pStart = lo === 0 ? a : lerpGeo(a, b, lo);
        const pEnd = hi === 1 ? b : lerpGeo(a, b, hi);
        if (lo === 0 && stroke.length > 0) stroke.push(pEnd);
        else { flush(); stroke = [pStart, pEnd]; }
        if (hi < 1) flush();
      }
    }
    flush(); // never bridge a pause gap
  }
  if (kept.length === 0) return [];

  // Re-project surviving strokes only into synthetic origin-centered coordinates.
  const anchorLon = kept[0][0].lon;
  let [keptMinLat, keptMaxLat] = [Infinity, -Infinity];
  for (const stroke of kept) for (const p of stroke) { keptMinLat = Math.min(keptMinLat, p.lat); keptMaxLat = Math.max(keptMaxLat, p.lat); }
  const refLat = (keptMinLat + keptMaxLat) / 2;
  const cosRef = Math.cos(refLat * RAD_PER_DEG);
  let [minX, maxX, minY, maxY] = [Infinity, -Infinity, Infinity, -Infinity];
  const projected = kept.map((stroke) => stroke.map((p) => {
    const x = wrapDeltaLon(p.lon, anchorLon) * METERS_PER_DEG * cosRef;
    const y = (p.lat - refLat) * METERS_PER_DEG;
    minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    return { x, y };
  }));
  const [centerX, centerY] = [(minX + maxX) / 2, (minY + maxY) / 2];
  const output: SharePoint[][] = [];
  for (const stroke of projected) {
    const synthetic: SharePoint[] = [];
    for (const p of stroke) {
      const [lat, lon] = [normZero((p.y - centerY) / METERS_PER_DEG), normZero((p.x - centerX) / METERS_PER_DEG)];
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return [];
      synthetic.push({ lat, lon });
    }
    if (synthetic.length >= 2) output.push(synthetic);
  }
  return output;
}
