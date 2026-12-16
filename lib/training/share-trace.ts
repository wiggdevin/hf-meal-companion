/**
 * Pure, deterministic derivation and SVG projection of a share-safe route trace.
 * Suppresses short routes (< 1000 m), trims the first and last 250 m travelled, excludes all
 * geometry (including re-visits and sparse connecting chords) within 250 m of either actual
 * endpoint, preserves pause breaks, and re-projects the surviving strokes onto synthetic
 * origin-centered coordinates so no real location or private metadata leaves the server.
 */

export type SharePoint = { lat: number; lon: number };
export type ShareTrackInput = { segments: readonly (readonly SharePoint[])[] };

export const SHARE_TRACE_WIDTH = 320;
export const SHARE_TRACE_HEIGHT = 180;
export const SHARE_TRACE_PAD = 16;

const EARTH_RADIUS_M = 6_371_000;
const RAD_PER_DEG = Math.PI / 180;
const METERS_PER_DEG = EARTH_RADIUS_M * RAD_PER_DEG;

const MIN_MOVING_DISTANCE_M = 1_000;
const HIDE_DISTANCE_M = 250;
const MAX_ABS_LAT = 80;
const MAX_LON_SPAN_DEG = 45;
const MAX_SPAN_M = 500_000;
const MIN_SUBEDGE_M = 1e-3;
const GOLDEN_RATIO = (Math.sqrt(5) - 1) / 2;

type Interval = readonly [number, number];

/** Great-circle distance between two geographic points in meters. */
export function distanceMeters(a: SharePoint, b: SharePoint): number {
  const h =
    Math.sin(((b.lat - a.lat) * RAD_PER_DEG) / 2) ** 2 +
    Math.cos(a.lat * RAD_PER_DEG) *
      Math.cos(b.lat * RAD_PER_DEG) *
      Math.sin(((b.lon - a.lon) * RAD_PER_DEG) / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(Math.min(1, h)));
}

/** Total moving distance across all segments of a track in meters (excluding pause gaps). */
export function trackDistanceMeters(track: ShareTrackInput): number {
  let distance = 0;
  for (const segment of track.segments) {
    for (let i = 1; i < segment.length; i++) {
      distance += distanceMeters(segment[i - 1], segment[i]);
    }
  }
  return distance;
}

function clamp01(t: number): number {
  return t <= 0 ? 0 : t >= 1 ? 1 : t;
}

function wrapDeltaLon(lon: number, refLon: number): number {
  let delta = lon - refLon;
  while (delta > 180) delta -= 360;
  while (delta <= -180) delta += 360;
  return delta;
}

function wrapLon(lon: number): number {
  const wrapped = (((lon + 180) % 360) + 360) % 360 - 180;
  return wrapped === -180 && lon > 0 ? 180 : wrapped;
}

function lerpGeo(a: SharePoint, b: SharePoint, t: number): SharePoint {
  return {
    lat: a.lat + t * (b.lat - a.lat),
    lon: wrapLon(a.lon + t * wrapDeltaLon(b.lon, a.lon)),
  };
}

function isValidCoordinate(p: SharePoint): boolean {
  return (
    Number.isFinite(p.lat) &&
    Number.isFinite(p.lon) &&
    Math.abs(p.lat) <= 90 &&
    Math.abs(p.lon) <= 180
  );
}

/**
 * Find the parameter interval [t1, t2] within [0, 1] where the linear chord a -> b enters
 * strictly inside `radiusM` of `center` (measured via spherical `distanceMeters`).
 */
function excludedDiskInterval(
  a: SharePoint,
  b: SharePoint,
  center: SharePoint,
  radiusM: number,
): Interval | null {
  const cosC = Math.cos(center.lat * RAD_PER_DEG);
  const ax = wrapDeltaLon(a.lon, center.lon) * METERS_PER_DEG * cosC;
  const ay = (a.lat - center.lat) * METERS_PER_DEG;
  const bx = wrapDeltaLon(b.lon, center.lon) * METERS_PER_DEG * cosC;
  const by = (b.lat - center.lat) * METERS_PER_DEG;
  const dx = bx - ax;
  const dy = by - ay;
  const qa = dx * dx + dy * dy;

  const dA = distanceMeters(a, center);
  const dB = distanceMeters(b, center);
  if (qa === 0) {
    return dA < radiusM ? [0, 1] : null;
  }

  // Fast reject when the chord stays well outside the disk in the center's tangent plane.
  const tPlanar = clamp01(-(ax * dx + ay * dy) / qa);
  const px = ax + tPlanar * dx;
  const py = ay + tPlanar * dy;
  const guard = radiusM * 1.05;
  if (px * px + py * py > guard * guard && dA >= guard && dB >= guard) {
    return null;
  }

  const distAt = (t: number) => distanceMeters(lerpGeo(a, b, t), center);

  // Locate the spherical minimum distance along the chord with golden-section search.
  let lo = 0;
  let hi = 1;
  let x1 = hi - GOLDEN_RATIO * (hi - lo);
  let x2 = lo + GOLDEN_RATIO * (hi - lo);
  let f1 = distAt(x1);
  let f2 = distAt(x2);
  for (let i = 0; i < 60; i++) {
    if (f1 < f2) {
      hi = x2;
      x2 = x1;
      f2 = f1;
      x1 = hi - GOLDEN_RATIO * (hi - lo);
      f1 = distAt(x1);
    } else {
      lo = x1;
      x1 = x2;
      f1 = f2;
      x2 = lo + GOLDEN_RATIO * (hi - lo);
      f2 = distAt(x2);
    }
  }
  let bestT = (lo + hi) / 2;
  let bestDist = distAt(bestT);
  if (dA < bestDist) {
    bestT = 0;
    bestDist = dA;
  }
  if (dB < bestDist) {
    bestT = 1;
    bestDist = dB;
  }
  if (bestDist >= radiusM) {
    return null;
  }

  let t1 = 0;
  if (dA >= radiusM) {
    let outT = 0;
    let inT = bestT;
    for (let i = 0; i < 56; i++) {
      const mid = (outT + inT) / 2;
      if (distAt(mid) < radiusM) inT = mid;
      else outT = mid;
    }
    t1 = outT;
  }

  let t2 = 1;
  if (dB >= radiusM) {
    let inT = bestT;
    let outT = 1;
    for (let i = 0; i < 56; i++) {
      const mid = (inT + outT) / 2;
      if (distAt(mid) < radiusM) inT = mid;
      else outT = mid;
    }
    t2 = outT;
  }

  return t2 > t1 ? [t1, t2] : null;
}

function subtractInterval(intervals: readonly Interval[], cut: Interval | null): Interval[] {
  if (!cut) return [...intervals];
  const [c0, c1] = cut;
  if (c1 <= c0) return [...intervals];
  const next: Interval[] = [];
  for (const [a, b] of intervals) {
    if (c1 <= a || c0 >= b) {
      next.push([a, b]);
    } else {
      if (c0 > a) next.push([a, c0]);
      if (c1 < b) next.push([c1, b]);
    }
  }
  return next;
}

function normalizeZero(n: number): number {
  return n === 0 ? 0 : n;
}

/**
 * Derive a share-safe, origin-centered synthetic route trace from a recorded private track.
 * Returns `[]` when the route is too short, completely hidden, or on unsupported geography.
 */
export function shareTrace(track: ShareTrackInput): SharePoint[][] {
  if (!track || !Array.isArray(track.segments) || track.segments.length === 0) {
    return [];
  }

  // Validate coordinates, reject unsupported geography, and compute total moving distance.
  let startPoint: SharePoint | null = null;
  let endPoint: SharePoint | null = null;
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minULon = Infinity;
  let maxULon = -Infinity;
  let totalMovingDistance = 0;

  for (const segment of track.segments) {
    if (!Array.isArray(segment)) return [];
    for (let i = 0; i < segment.length; i++) {
      const raw = segment[i];
      if (!raw || !isValidCoordinate(raw)) return [];
      if (Math.abs(raw.lat) > MAX_ABS_LAT) return [];

      const pt: SharePoint = { lat: raw.lat, lon: raw.lon };
      if (!startPoint) startPoint = pt;
      endPoint = pt;

      if (pt.lat < minLat) minLat = pt.lat;
      if (pt.lat > maxLat) maxLat = pt.lat;
      const uLon = wrapDeltaLon(pt.lon, startPoint.lon);
      if (uLon < minULon) minULon = uLon;
      if (uLon > maxULon) maxULon = uLon;

      if (i > 0) {
        const prev = segment[i - 1];
        if (Math.abs(wrapDeltaLon(pt.lon, prev.lon)) > MAX_LON_SPAN_DEG) return [];
        const step = distanceMeters(prev, pt);
        if (!Number.isFinite(step)) return [];
        totalMovingDistance += step;
      }
    }
  }

  if (!startPoint || !endPoint || totalMovingDistance < MIN_MOVING_DISTANCE_M) {
    return [];
  }

  const trackMidLat = (minLat + maxLat) / 2;
  const trackCos = Math.cos(trackMidLat * RAD_PER_DEG);
  const northSpan = (maxLat - minLat) * METERS_PER_DEG;
  const eastSpan = (maxULon - minULon) * METERS_PER_DEG * trackCos;
  if (
    maxULon - minULon > MAX_LON_SPAN_DEG ||
    northSpan > MAX_SPAN_M ||
    eastSpan > MAX_SPAN_M
  ) {
    return [];
  }

  // Clip every moving edge against travelled distance and both actual endpoint disks.
  const maxKeepDist = totalMovingDistance - HIDE_DISTANCE_M;
  const keptGeoStrokes: SharePoint[][] = [];
  let travelled = 0;

  for (const segment of track.segments) {
    let currentStroke: SharePoint[] = [];
    const flush = () => {
      if (currentStroke.length >= 2) {
        keptGeoStrokes.push(currentStroke);
      }
      currentStroke = [];
    };

    for (let i = 1; i < segment.length; i++) {
      const a: SharePoint = { lat: segment[i - 1].lat, lon: segment[i - 1].lon };
      const b: SharePoint = { lat: segment[i].lat, lon: segment[i].lon };
      const edgeLen = distanceMeters(a, b);
      const s0 = travelled;
      const s1 = travelled + edgeLen;
      travelled = s1;

      if (edgeLen === 0) continue;

      const tMin = Math.max(0, (HIDE_DISTANCE_M - s0) / edgeLen);
      const tMax = Math.min(1, (maxKeepDist - s0) / edgeLen);
      if (tMin >= tMax) {
        flush();
        continue;
      }

      let intervals: Interval[] = [[tMin, tMax]];
      intervals = subtractInterval(intervals, excludedDiskInterval(a, b, startPoint, HIDE_DISTANCE_M));
      if (intervals.length > 0) {
        intervals = subtractInterval(intervals, excludedDiskInterval(a, b, endPoint, HIDE_DISTANCE_M));
      }

      const validIntervals = intervals.filter(([lo, hi]) => (hi - lo) * edgeLen >= MIN_SUBEDGE_M);
      if (validIntervals.length === 0) {
        flush();
        continue;
      }

      for (const [lo, hi] of validIntervals) {
        const pStart = lo === 0 ? a : lerpGeo(a, b, lo);
        const pEnd = hi === 1 ? b : lerpGeo(a, b, hi);

        if (lo === 0 && currentStroke.length > 0) {
          currentStroke.push(pEnd);
        } else {
          flush();
          currentStroke = [pStart, pEnd];
        }

        if (hi < 1) {
          flush();
        }
      }
    }

    // Never join across a pause between segments.
    flush();
  }

  if (keptGeoStrokes.length === 0) {
    return [];
  }

  // Re-project surviving geometry only (never hidden endpoints) into synthetic origin coordinates.
  const anchorLon = keptGeoStrokes[0][0].lon;
  let keptMinLat = Infinity;
  let keptMaxLat = -Infinity;
  for (const stroke of keptGeoStrokes) {
    for (const p of stroke) {
      if (p.lat < keptMinLat) keptMinLat = p.lat;
      if (p.lat > keptMaxLat) keptMaxLat = p.lat;
    }
  }
  const refLat = (keptMinLat + keptMaxLat) / 2;
  const cosRef = Math.cos(refLat * RAD_PER_DEG);

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  const projected = keptGeoStrokes.map((stroke) =>
    stroke.map((p) => {
      const x = wrapDeltaLon(p.lon, anchorLon) * METERS_PER_DEG * cosRef;
      const y = (p.lat - refLat) * METERS_PER_DEG;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      return { x, y };
    }),
  );

  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;

  const output: SharePoint[][] = [];
  for (const stroke of projected) {
    const synthetic: SharePoint[] = [];
    for (const p of stroke) {
      const lat = normalizeZero((p.y - centerY) / METERS_PER_DEG);
      const lon = normalizeZero((p.x - centerX) / METERS_PER_DEG);
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
        return [];
      }
      synthetic.push({ lat, lon });
    }
    if (synthetic.length >= 2) {
      output.push(synthetic);
    }
  }

  return output;
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

/**
 * Project synthetic route segments into fitted SVG path strings (one `M ... L ...` string per
 * segment with at least two finite points). Preserves aspect ratio using cosine-latitude scaling.
 */
export function projectShareTrace(
  segments: readonly (readonly SharePoint[])[],
  width = SHARE_TRACE_WIDTH,
  height = SHARE_TRACE_HEIGHT,
  pad = SHARE_TRACE_PAD,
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
