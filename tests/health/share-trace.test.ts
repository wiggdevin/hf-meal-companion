import { describe, expect, it } from "vitest";
import { projectRouteSegments } from "@/components/training/RouteTrace";
import { shareTrace, type SharePoint } from "@/lib/training/share-trace";
import { distanceMeters, exampleTrack, trackSchema, type Track } from "@/lib/training/track";

const EARTH_RADIUS_M = 6_371_000;
const METERS_PER_DEG = (Math.PI / 180) * EARTH_RADIUS_M;

function wrapLon(lon: number): number {
  const w = (((lon + 180) % 360) + 360) % 360 - 180;
  return w === -180 && lon > 0 ? 180 : w;
}

/** Build a coordinate offset by (eastM, northM) from a local origin. */
function offsetPoint(origin: SharePoint, eastM: number, northM: number): SharePoint {
  const cosLat = Math.cos((origin.lat * Math.PI) / 180);
  return {
    lat: origin.lat + northM / METERS_PER_DEG,
    lon: wrapLon(origin.lon + eastM / (METERS_PER_DEG * cosLat)),
  };
}

/** Build a valid schema-checked Track from ordered segments of raw coordinates. */
function buildTrack(segments: SharePoint[][], sport: "run" | "ride" = "run"): Track {
  const baseMs = Date.UTC(2026, 11, 13, 8, 0, 0);
  let tick = 0;
  const timed = segments.map((seg, segIdx) => {
    if (segIdx > 0) tick += 30; // 30 s pause gap between segments
    return seg.map((p) => {
      tick += 5;
      return { lat: p.lat, lon: p.lon, at: new Date(baseMs + tick * 1000).toISOString() };
    });
  });
  return trackSchema.parse({
    version: 1,
    source: "recorder",
    id: "6f14af1f-ac0b-4c65-8754-989db9191572",
    sport,
    start: new Date(baseMs).toISOString(),
    end: new Date(baseMs + (tick + 10) * 1000).toISOString(),
    tz: "UTC",
    segments: timed,
  });
}

function strokeLengthMeters(stroke: readonly SharePoint[]): number {
  let total = 0;
  for (let i = 1; i < stroke.length; i++) {
    total += distanceMeters(stroke[i - 1], stroke[i]);
  }
  return total;
}

function traceLengthMeters(strokes: readonly (readonly SharePoint[])[]): number {
  return strokes.reduce((sum, s) => sum + strokeLengthMeters(s), 0);
}

/** Minimum distance in meters from a point C to a synthetic chord A -> B near origin (0, 0). */
function minPointToChordMeters(a: SharePoint, b: SharePoint, c: SharePoint): number {
  const ax = (a.lon - c.lon) * METERS_PER_DEG;
  const ay = (a.lat - c.lat) * METERS_PER_DEG;
  const bx = (b.lon - c.lon) * METERS_PER_DEG;
  const by = (b.lat - c.lat) * METERS_PER_DEG;
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  const t = lenSq === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lenSq));
  return Math.hypot(ax + t * dx, ay + t * dy);
}

/** Minimum distance in meters from any point or chord in `strokes` to `center`. */
function minTraceDistanceMeters(strokes: readonly (readonly SharePoint[])[], center: SharePoint): number {
  let best = Infinity;
  for (const stroke of strokes) {
    for (let i = 1; i < stroke.length; i++) {
      best = Math.min(best, minPointToChordMeters(stroke[i - 1], stroke[i], center));
    }
  }
  return best;
}

function boundingBox(strokes: readonly (readonly SharePoint[])[]) {
  const pts = strokes.flat();
  const lats = pts.map((p) => p.lat);
  const lons = pts.map((p) => p.lon);
  return {
    minLat: Math.min(...lats),
    maxLat: Math.max(...lats),
    minLon: Math.min(...lons),
    maxLon: Math.max(...lons),
  };
}

describe("shareTrace", () => {
  const sf: SharePoint = { lat: 37.7749, lon: -122.4194 };
  const tokyo: SharePoint = { lat: 35.6762, lon: 139.6503 };

  describe("short routes and suppression", () => {
    it("returns [] when total moving distance is below 1000 m", () => {
      const pts = Array.from({ length: 20 }, (_, i) => offsetPoint(sf, i * 50, 0)); // 950 m
      expect(shareTrace(buildTrack([pts]))).toEqual([]);

      const almost = [offsetPoint(sf, 0, 0), offsetPoint(sf, 999, 0)];
      expect(shareTrace(buildTrack([almost]))).toEqual([]);
    });

    it("excludes pause jumps from moving distance when checking the 1000 m minimum", () => {
      const seg1 = [offsetPoint(sf, 0, 0), offsetPoint(sf, 500, 0)];
      const seg2 = [offsetPoint(sf, 2500, 0), offsetPoint(sf, 2950, 0)]; // 950 m moving, 2 km jump
      expect(shareTrace(buildTrack([seg1, seg2]))).toEqual([]);
    });

    it("returns [] when a >= 1000 m route stays entirely within 250 m of its endpoints", () => {
      // Back-and-forth within 200 m of origin (1200 m total moving distance).
      const pts = [0, 200, 0, 200, 0, 200, 0].map((x) => offsetPoint(sf, x, 0));
      expect(shareTrace(buildTrack([pts]))).toEqual([]);

      // 0 -> 400 -> 0 -> 400 (1200 m total): S=0 hides [0,250), E=400 hides (150,400].
      const covered = [0, 400, 0, 400].map((x) => offsetPoint(sf, x, 0));
      expect(shareTrace(buildTrack([covered]))).toEqual([]);
    });
  });

  describe("straight routes and privacy", () => {
    it("hides the first and last 250 m, centers at origin, preserves direction, and strips metadata", () => {
      // 2000 m straight northeast (45 deg): ~1414.2 m east and ~1414.2 m north.
      const step = 100 / Math.SQRT2;
      const pts = Array.from({ length: 21 }, (_, i) => offsetPoint(sf, i * step, i * step));
      const result = shareTrace(buildTrack([pts]));

      expect(result).toHaveLength(1);
      expect(result[0].length).toBeGreaterThanOrEqual(2);
      expect(traceLengthMeters(result)).toBeCloseTo(1500, 0);

      // Direction preserved: monotonically northeast.
      const first = result[0][0];
      const last = result[0][result[0].length - 1];
      expect(last.lat).toBeGreaterThan(first.lat);
      expect(last.lon).toBeGreaterThan(first.lon);
      expect((last.lon - first.lon) / (last.lat - first.lat)).toBeCloseTo(1, 2);

      // Synthetic origin-centered coordinates: real SF coordinates never appear.
      const box = boundingBox(result);
      expect((box.minLat + box.maxLat) / 2).toBeCloseTo(0, 10);
      expect((box.minLon + box.maxLon) / 2).toBeCloseTo(0, 10);
      expect(Math.abs(box.maxLat)).toBeLessThan(0.02);
      expect(Math.abs(box.maxLon)).toBeLessThan(0.02);

      // Strictly finite { lat, lon } objects with no timestamps, ids, or extra keys.
      for (const stroke of result) {
        for (const p of stroke) {
          expect(Object.keys(p).sort()).toEqual(["lat", "lon"]);
          expect(Number.isFinite(p.lat)).toBe(true);
          expect(Number.isFinite(p.lon)).toBe(true);
        }
      }
    });

    it("produces identical synthetic geometry for the same route shape at different locations", () => {
      const shape = (origin: SharePoint) =>
        [
          [0, 0],
          [600, 0],
          [600, 800],
          [1200, 800],
        ].map(([x, y]) => offsetPoint(origin, x, y));

      const sfTrace = shareTrace(buildTrack([shape(sf)]));
      const tokyoTrace = shareTrace(buildTrack([shape(tokyo)]));

      expect(sfTrace).toHaveLength(1);
      expect(tokyoTrace).toHaveLength(1);
      expect(sfTrace[0].length).toBe(tokyoTrace[0].length);
      for (let i = 0; i < sfTrace[0].length; i++) {
        expect(sfTrace[0][i].lat).toBeCloseTo(tokyoTrace[0][i].lat, 5);
        expect(sfTrace[0][i].lon).toBeCloseTo(tokyoTrace[0][i].lon, 5);
      }
    });

    it("keeps the middle 500 m for a straight route just over 1000 m", () => {
      const pts = [offsetPoint(sf, 0, 0), offsetPoint(sf, 1001, 0)];
      const result = shareTrace(buildTrack([pts]));
      expect(result).toHaveLength(1);
      expect(traceLengthMeters(result)).toBeCloseTo(501, 0);
    });
  });

  describe("out-and-back routes", () => {
    it("hides both ends of a 1200 m out-and-back and keeps the outer stem", () => {
      const outbound = Array.from({ length: 13 }, (_, i) => offsetPoint(sf, i * 50, 0)); // 0 -> 600
      const inbound = Array.from({ length: 12 }, (_, i) => offsetPoint(sf, (11 - i) * 50, 0)); // 550 -> 0
      const result = shareTrace(buildTrack([[...outbound, ...inbound]]));

      expect(result).toHaveLength(1);
      expect(traceLengthMeters(result)).toBeCloseTo(700, 0); // 250 -> 600 -> 250
      const box = boundingBox(result);
      expect((box.maxLon - box.minLon) * METERS_PER_DEG).toBeCloseTo(350, 0);
    });

    it("breaks a double out-and-back when it re-enters the 250 m origin zone mid-route", () => {
      const leg = (from: number, to: number, steps: number) =>
        Array.from({ length: steps }, (_, i) => offsetPoint(sf, from + ((to - from) * (i + 1)) / steps, 0));
      const pts = [
        offsetPoint(sf, 0, 0),
        ...leg(0, 600, 12),
        ...leg(600, 0, 12),
        ...leg(0, 600, 12),
        ...leg(600, 0, 12),
      ];
      const result = shareTrace(buildTrack([pts]));

      expect(result).toHaveLength(2);
      expect(strokeLengthMeters(result[0])).toBeCloseTo(700, 0);
      expect(strokeLengthMeters(result[1])).toBeCloseTo(700, 0);
    });
  });

  describe("loops passing origin or endpoint mid-way", () => {
    it("excludes a mid-way revisit through the origin and breaks into two separate strokes", () => {
      // Symmetric figure-8 centered at sf:
      // East loop: (0,0) -> (600,0) -> (600,600) -> (0,600) -> (0,0)  (2400 m)
      // West loop: (0,0) -> (-600,0) -> (-600,-600) -> (0,-600) -> (0,0) (2400 m)
      const denseSegment = (from: [number, number], to: [number, number], steps: number) =>
        Array.from({ length: steps }, (_, i) => {
          const t = (i + 1) / steps;
          return offsetPoint(sf, from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t);
        });

      const vertices: [number, number][] = [
        [0, 0],
        [600, 0],
        [600, 600],
        [0, 600],
        [0, 0],
        [-600, 0],
        [-600, -600],
        [0, -600],
        [0, 0],
      ];
      const pts: SharePoint[] = [offsetPoint(sf, 0, 0)];
      for (let i = 1; i < vertices.length; i++) {
        pts.push(...denseSegment(vertices[i - 1], vertices[i], 12));
      }

      const result = shareTrace(buildTrack([pts]));
      expect(result).toHaveLength(2);

      // Because the figure-8 is point-symmetric about sf, the synthetic origin (0, 0) corresponds
      // to sf itself. Every kept point and chord must stay >= 250 m from (0, 0).
      expect(minTraceDistanceMeters(result, { lat: 0, lon: 0 })).toBeGreaterThanOrEqual(249.5);
      // Each petal loses 250 m leaving and 250 m returning = 1900 m kept per petal.
      expect(strokeLengthMeters(result[0])).toBeCloseTo(1900, 0);
      expect(strokeLengthMeters(result[1])).toBeCloseTo(1900, 0);
    });

    it("excludes mid-route geometry within 250 m of a distinct finish endpoint", () => {
      // Start at (0,0), pass right through the future finish E=(0, 800) mid-route, loop far east,
      // and finish at E=(0, 800).
      const pts = [
        [0, 0],
        [0, 800], // passes directly through future E!
        [0, 1400],
        [800, 1400],
        [800, 800],
        [0, 800], // actual finish E
      ].map(([x, y]) => offsetPoint(sf, x, y));

      const result = shareTrace(buildTrack([pts]));
      // Segment 1: (0,250) -> (0,550) [stopped 250 m before E]
      // Segment 2: (0,1050) -> (0,1400) -> (800,1400) -> (800,800) -> (250,800)
      expect(result).toHaveLength(2);
      expect(strokeLengthMeters(result[0])).toBeCloseTo(300, 0);
      expect(strokeLengthMeters(result[1])).toBeCloseTo(350 + 800 + 600 + 550, 0);
    });
  });

  describe("pauses and singleton strokes", () => {
    it("never joins across a pause and preserves both surviving strokes", () => {
      const seg1 = Array.from({ length: 17 }, (_, i) => offsetPoint(sf, i * 50, 0)); // 0 -> 800 m
      const seg2 = Array.from({ length: 21 }, (_, i) => offsetPoint(sf, 1000 + i * 50, 0)); // 1000 -> 2000 m
      const result = shareTrace(buildTrack([seg1, seg2]));

      expect(result).toHaveLength(2);
      expect(strokeLengthMeters(result[0])).toBeCloseTo(550, 0); // 250 -> 800
      expect(strokeLengthMeters(result[1])).toBeCloseTo(750, 0); // 1000 -> 1750

      // Pause gap (800 -> 1000 = 200 m) remains open between stroke 0 end and stroke 1 start.
      const gap = distanceMeters(result[0][result[0].length - 1], result[1][0]);
      expect(gap).toBeCloseTo(200, 0);
    });

    it("drops segments wholly hidden or touching the 250 m boundary at a single point", () => {
      // Segment 1 ends right at 250 m from S -> zero visible length (must not emit a singleton).
      const seg1 = [offsetPoint(sf, 0, 0), offsetPoint(sf, 250, 0)];
      // Segment 2 resumes at 300 m and runs to 1600 m -> 1050 m visible (300 -> 1350).
      const seg2 = [offsetPoint(sf, 300, 0), offsetPoint(sf, 1600, 0)];
      const result = shareTrace(buildTrack([seg1, seg2]));

      expect(result).toHaveLength(1);
      expect(result[0].length).toBeGreaterThanOrEqual(2);
      expect(strokeLengthMeters(result[0])).toBeCloseTo(1050, 0);
    });

    it("handles exampleTrack() cleanly and produces valid RouteTrace paths", () => {
      const trace = shareTrace(exampleTrack());
      expect(trace).toHaveLength(2);
      for (const stroke of trace) {
        expect(stroke.length).toBeGreaterThanOrEqual(2);
      }
      const paths = projectRouteSegments(trace);
      expect(paths).toHaveLength(2);
      for (const d of paths) {
        expect(d).toMatch(/^M[\d.-]+ [\d.-]+(?: L[\d.-]+ [\d.-]+)+$/);
      }
    });
  });

  describe("sparse chords", () => {
    it("clips a single sparse connecting chord that cuts straight across the 250 m origin disk", () => {
      // Symmetric around sf=(0,0) so synthetic (0,0) aligns with sf:
      // Go west to -600, north to +600, diagonal sparse chord directly across (0,0) to (+600,-600),
      // then north to (+600,0) and back to (0,0).
      const pts = [
        [0, 0],
        [-600, 0],
        [-600, 600],
        [600, -600], // single sparse chord of length ~1697 m passing straight through (0,0)!
        [600, 0],
        [0, 0],
      ].map(([x, y]) => offsetPoint(sf, x, y));

      const result = shareTrace(buildTrack([pts]));
      expect(result).toHaveLength(2);
      expect(minTraceDistanceMeters(result, { lat: 0, lon: 0 })).toBeGreaterThanOrEqual(249.5);
    });

    it("splits a single sparse chord crossing both start and end 250 m disks into three strokes", () => {
      // S = (0, 0), E = (600, 0). A sparse chord runs from (-600, 0) to (+1200, 0), crossing BOTH disks!
      const pts = [
        [0, 0],
        [0, 600],
        [-600, 600],
        [-600, 0],
        [1200, 0], // crosses S disk (-250..+250) and E disk (+350..+850), leaving +250..+350 in between!
        [1200, -600],
        [600, -600],
        [600, 0],
      ].map(([x, y]) => offsetPoint(sf, x, y));

      const result = shareTrace(buildTrack([pts]));
      // Stroke 0: (0,250) -> (0,600) -> (-600,600) -> (-600,0) -> (-250,0)
      // Stroke 1: (+250,0) -> (+350,0) [the 100 m safe window between S and E disks]
      // Stroke 2: (+850,0) -> (1200,0) -> (1200,-600) -> (600,-600) -> (600,-250)
      expect(result).toHaveLength(3);
      expect(strokeLengthMeters(result[1])).toBeCloseTo(100, 0);
    });
  });

  describe("high latitude, date line, and unsupported geography", () => {
    it("preserves aspect ratio and direction at high latitude (70 deg N) including in RouteTrace", () => {
      const highLat: SharePoint = { lat: 70.0, lon: 19.0 };
      // L-shape: 1000 m East, then 1000 m North -> visible legs are 750 m East and 750 m North.
      const pts = [
        offsetPoint(highLat, 0, 0),
        offsetPoint(highLat, 1000, 0),
        offsetPoint(highLat, 1000, 1000),
      ];
      const result = shareTrace(buildTrack([pts]));

      expect(result).toHaveLength(1);
      expect(result[0]).toHaveLength(3);

      const [p0, corner, p2] = result[0];
      const eastSpan = (corner.lon - p0.lon) * METERS_PER_DEG;
      const northSpan = (p2.lat - corner.lat) * METERS_PER_DEG;
      expect(eastSpan).toBeCloseTo(750, 0);
      expect(northSpan).toBeCloseTo(750, 0);
      expect(eastSpan / northSpan).toBeCloseTo(1, 2);

      // Verify RouteTrace preserves the 1:1 aspect ratio too.
      const [path] = projectRouteSegments(result, 200, 200, 20);
      const coords = Array.from(path.matchAll(/[ML]([\d.-]+) ([\d.-]+)/g), (m) => ({
        x: Number(m[1]),
        y: Number(m[2]),
      }));
      expect(coords).toHaveLength(3);
      const svgWidth = coords[1].x - coords[0].x;
      const svgHeight = coords[1].y - coords[2].y; // SVG y grows downward, so North is decreasing y
      expect(svgWidth).toBeGreaterThan(0);
      expect(svgHeight).toBeGreaterThan(0);
      expect(svgWidth / svgHeight).toBeCloseTo(1, 2);
    });

    it("handles a route crossing the international date line smoothly without wrap artifacts", () => {
      const dateLineOrigin: SharePoint = { lat: 10.0, lon: 179.995 };
      // Goes ~2000 m East across +180/-180, then 1000 m North.
      const pts = [
        offsetPoint(dateLineOrigin, 0, 0),
        offsetPoint(dateLineOrigin, 700, 0),
        offsetPoint(dateLineOrigin, 1400, 0),
        offsetPoint(dateLineOrigin, 2000, 0),
        offsetPoint(dateLineOrigin, 2000, 1000),
      ];
      // Confirm the input actually crosses from positive to negative longitude.
      expect(pts[0].lon).toBeGreaterThan(179);
      expect(pts[pts.length - 1].lon).toBeLessThan(-179);

      const result = shareTrace(buildTrack([pts]));
      expect(result).toHaveLength(1);
      expect(traceLengthMeters(result)).toBeCloseTo(2500, 0);

      const box = boundingBox(result);
      expect((box.maxLon - box.minLon) * METERS_PER_DEG).toBeCloseTo(1750, 0);
      expect((box.maxLat - box.minLat) * METERS_PER_DEG).toBeCloseTo(750, 0);
    });

    it("clips a sparse chord crossing the date line right through the origin disk", () => {
      const origin: SharePoint = { lat: 60.0, lon: 179.998 };
      // Symmetric figure-8 / bowtie across 180 deg at 60 deg N:
      // sparse chord from (-600, 0) to (+600, 0) crosses both the date line and the 250 m origin disk!
      const pts = [
        [0, 0],
        [-600, 0],
        [-600, 600],
        [600, -600],
        [600, 0],
        [0, 0],
      ].map(([x, y]) => offsetPoint(origin, x, y));

      expect(pts[1].lon).toBeGreaterThan(179);
      expect(pts[3].lon).toBeLessThan(-179);

      const result = shareTrace(buildTrack([pts]));
      expect(result).toHaveLength(2);
      expect(minTraceDistanceMeters(result, { lat: 0, lon: 0 })).toBeGreaterThanOrEqual(249.5);
    });

    it("falls back safely to [] near the poles", () => {
      const northPole = [
        { lat: 89.5, lon: 0 },
        { lat: 89.52, lon: 0 },
      ];
      const southPole = [
        { lat: -85.0, lon: 10 },
        { lat: -85.02, lon: 10 },
      ];
      expect(shareTrace(buildTrack([northPole]))).toEqual([]);
      expect(shareTrace(buildTrack([southPole]))).toEqual([]);
    });

    it("falls back safely to [] on unsupported cross-globe jumps or non-finite coordinates", () => {
      const crossGlobe = buildTrack([
        [
          { lat: 0, lon: 0 },
          { lat: 0, lon: 0.01 },
        ],
        [
          { lat: 0, lon: 100 },
          { lat: 0, lon: 100.01 },
        ],
      ]);
      expect(shareTrace(crossGlobe)).toEqual([]);

      const base = buildTrack([
        [offsetPoint(sf, 0, 0), offsetPoint(sf, 1500, 0)],
      ]);
      const withNaN: Track = {
        ...base,
        segments: [
          [
            base.segments[0][0],
            { ...base.segments[0][1], lat: Number.NaN },
          ],
        ],
      };
      expect(shareTrace(withNaN)).toEqual([]);
    });
  });
});
