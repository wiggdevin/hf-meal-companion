import { describe, expect, it } from "vitest";
import { distanceMeters, projectShareTrace, shareTrace, type SharePoint, type ShareTrackInput } from "@/lib/training/share-trace";
import { exampleTrack, movingMs, trackSchema, trackSplits, trackSummary, trackSummarySchema, type Track } from "@/lib/training/track";

const M_PER_DEG = (Math.PI / 180) * 6_371_000;
const wrapLon = (lon: number) => {
  const w = ((((lon + 180) % 360) + 360) % 360) - 180;
  return w === -180 && lon > 0 ? 180 : w;
};
const off = (o: SharePoint, e: number, n: number): SharePoint => ({
  lat: o.lat + n / M_PER_DEG, lon: wrapLon(o.lon + e / (M_PER_DEG * Math.cos((o.lat * Math.PI) / 180))),
});
const path = (o: SharePoint, coords: readonly (readonly [number, number])[]) => coords.map(([x, y]) => off(o, x, y));
const line = (o: SharePoint, n: number, dx: number, dy: number, x0 = 0) => Array.from({ length: n }, (_, i) => off(o, x0 + i * dx, i * dy));
const dense = (o: SharePoint, verts: readonly (readonly [number, number])[], steps: number) =>
  verts.slice(1).reduce<SharePoint[]>((acc, b, idx) => [...acc, ...Array.from({ length: steps }, (_, i) => {
    const [a, t] = [verts[idx], (i + 1) / steps];
    return off(o, a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t);
  })], [off(o, verts[0][0], verts[0][1])]);
function trace(...segments: SharePoint[][]) {
  const baseMs = Date.UTC(2026, 11, 13, 8, 0, 0);
  let tick = 0;
  return shareTrace({ segments: segments.map((seg, i) => {
    if (i > 0) tick += 30;
    return seg.map((p) => ({ lat: p.lat, lon: p.lon, at: new Date(baseMs + (tick += 5) * 1000).toISOString() }));
  }) });
}
const sLen = (s: readonly SharePoint[]) => s.slice(1).reduce((sum, p, i) => sum + distanceMeters(s[i], p), 0);
const tLen = (ss: readonly (readonly SharePoint[])[]) => ss.reduce((sum, s) => sum + sLen(s), 0);
const expectLens = (ss: readonly (readonly SharePoint[])[], lens: number[]) => {
  expect(ss).toHaveLength(lens.length);
  lens.forEach((l, i) => expect(sLen(ss[i])).toBeCloseTo(l, 0));
};
function minDist(ss: readonly (readonly SharePoint[])[], c: SharePoint) {
  let best = Infinity;
  for (const s of ss) for (let i = 1; i < s.length; i++) {
    const [ax, ay] = [(s[i - 1].lon - c.lon) * M_PER_DEG, (s[i - 1].lat - c.lat) * M_PER_DEG];
    const [dx, dy] = [(s[i].lon - c.lon) * M_PER_DEG - ax, (s[i].lat - c.lat) * M_PER_DEG - ay];
    const t = dx * dx + dy * dy === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy)));
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
}
function bbox(ss: readonly (readonly SharePoint[])[]) {
  const pts = ss.flat();
  const [lats, lons] = [pts.map((p) => p.lat), pts.map((p) => p.lon)];
  return { minLat: Math.min(...lats), maxLat: Math.max(...lats), minLon: Math.min(...lons), maxLon: Math.max(...lons) };
}
describe("shareTrace", () => {
  const [sf, tokyo, origin] = [{ lat: 37.7749, lon: -122.4194 }, { lat: 35.6762, lon: 139.6503 }, { lat: 0, lon: 0 }];
  const chord: [number, number][] = [[0, 0], [-600, 0], [-600, 600], [600, -600], [600, 0], [0, 0]];
  it("suppresses short tracks, pause jumps, endpoint-covered routes, poles, cross-globe jumps, and NaN", () => {
    const p = path(sf, [[0, 0], [1500, 0]]);
    const nanInput: ShareTrackInput = { segments: [[p[0], { lat: Number.NaN, lon: p[1].lon }]] };
    expect([trace(line(sf, 20, 50, 0)), trace(path(sf, [[0, 0], [999, 0]])),
      trace(path(sf, [[0, 0], [500, 0]]), path(sf, [[2500, 0], [2950, 0]])),
      trace([0, 200, 0, 200, 0, 200, 0].map((x) => off(sf, x, 0))), trace([0, 400, 0, 400].map((x) => off(sf, x, 0))),
      trace([{ lat: 89.5, lon: 0 }, { lat: 89.52, lon: 0 }]), trace([{ lat: -85.0, lon: 10 }, { lat: -85.02, lon: 10 }]),
      trace([{ lat: 0, lon: 0 }, { lat: 0, lon: 0.01 }], [{ lat: 0, lon: 100 }, { lat: 0, lon: 100.01 }]), shareTrace(nanInput)])
      .toEqual([[], [], [], [], [], [], [], [], []]);
  });
  it("hides 250 m ends, centers at origin, preserves direction, strips metadata, and is location-invariant", () => {
    const step = 100 / Math.SQRT2;
    const res = trace(line(sf, 21, step, step));
    expectLens(res, [1500]); expect(res[0].length).toBeGreaterThanOrEqual(2);
    const [first, last, box] = [res[0][0], res[0].at(-1)!, bbox(res)];
    expect(last.lat).toBeGreaterThan(first.lat); expect(last.lon).toBeGreaterThan(first.lon);
    expect((last.lon - first.lon) / (last.lat - first.lat)).toBeCloseTo(1, 2);
    expect((box.minLat + box.maxLat) / 2).toBeCloseTo(0, 10); expect((box.minLon + box.maxLon) / 2).toBeCloseTo(0, 10);
    expect(Math.max(Math.abs(box.maxLat), Math.abs(box.maxLon))).toBeLessThan(0.02);
    for (const s of res) for (const p of s) {
      expect([Object.keys(p).sort(), Number.isFinite(p.lat), Number.isFinite(p.lon)]).toEqual([["lat", "lon"], true, true]);
    }
    const shape = (o: SharePoint) => path(o, [[0, 0], [600, 0], [600, 800], [1200, 800]]);
    const [a, b] = [trace(shape(sf)), trace(shape(tokyo))];
    expect([a.length, b.length, a[0].length]).toEqual([1, 1, b[0].length]);
    for (let i = 0; i < a[0].length; i++) {
      expect(a[0][i].lat).toBeCloseTo(b[0][i].lat, 5); expect(a[0][i].lon).toBeCloseTo(b[0][i].lon, 5);
    }
    expectLens(trace(path(sf, [[0, 0], [1001, 0]])), [501]);
  });
  it("handles out-and-backs, revisited origin/finish loops, pauses, singleton drops, and exampleTrack SVG", () => {
    const oab = trace([...line(sf, 13, 50, 0), ...Array.from({ length: 12 }, (_, i) => off(sf, (11 - i) * 50, 0))]);
    expectLens(oab, [700]); expect((bbox(oab).maxLon - bbox(oab).minLon) * M_PER_DEG).toBeCloseTo(350, 0);
    expectLens(trace(dense(sf, [[0, 0], [600, 0], [0, 0], [600, 0], [0, 0]], 12)), [700, 700]);
    const fig8 = trace(dense(sf, [[0, 0], [600, 0], [600, 600], [0, 600], [0, 0], [-600, 0], [-600, -600], [0, -600], [0, 0]], 12));
    expectLens(fig8, [1900, 1900]); expect(minDist(fig8, origin)).toBeGreaterThanOrEqual(249.5);
    expectLens(trace(path(sf, [[0, 0], [0, 800], [0, 1400], [800, 1400], [800, 800], [0, 800]])), [300, 2300]);
    const paused = trace(line(sf, 17, 50, 0), line(sf, 21, 50, 0, 1000));
    expectLens(paused, [550, 750]); expect(distanceMeters(paused[0].at(-1)!, paused[1][0])).toBeCloseTo(200, 0);
    const dropped = trace(path(sf, [[0, 0], [250, 0]]), path(sf, [[300, 0], [1600, 0]]));
    expectLens(dropped, [1050]); expect(dropped[0].length).toBeGreaterThanOrEqual(2);
    const exPts = Array.from({ length: 121 }, (_, i) => ({ lat: Number((0.003 * Math.sin(i / 10)).toFixed(6)), lon: i * 0.00019,
      at: new Date(Date.UTC(2026, 11, 12, 16, 0, 8 * i)).toISOString() }));
    const ex = shareTrace({ segments: [exPts.slice(0, 55), exPts.slice(65)] });
    expect(ex).toHaveLength(2);
    for (const s of ex) expect(s.length).toBeGreaterThanOrEqual(2);
    const svgPaths = projectShareTrace(ex);
    expect(svgPaths).toHaveLength(2);
    for (const d of svgPaths) expect(d).toMatch(/^M[\d.-]+ [\d.-]+(?: L[\d.-]+ [\d.-]+)+$/);
  });
  it("clips sparse chords across origin/date-line disks and preserves high-latitude/date-line geometry", () => {
    const c1 = trace(path(sf, chord));
    expect(c1).toHaveLength(2); expect(minDist(c1, origin)).toBeGreaterThanOrEqual(249.5);
    const c2 = trace(path(sf, [[0, 0], [0, 600], [-600, 600], [-600, 0], [1200, 0], [1200, -600], [600, -600], [600, 0]]));
    expect(c2).toHaveLength(3); expect(sLen(c2[1])).toBeCloseTo(100, 0);
    const dlChord = path({ lat: 60.0, lon: 179.998 }, chord);
    expect(dlChord[1].lon).toBeGreaterThan(179); expect(dlChord[3].lon).toBeLessThan(-179);
    const c3 = trace(dlChord);
    expect(c3).toHaveLength(2); expect(minDist(c3, origin)).toBeGreaterThanOrEqual(249.5);
    const hi = trace(path({ lat: 70.0, lon: 19.0 }, [[0, 0], [1000, 0], [1000, 1000]]));
    expect([hi.length, hi[0].length]).toEqual([1, 3]);
    const [east, north] = [(hi[0][1].lon - hi[0][0].lon) * M_PER_DEG, (hi[0][2].lat - hi[0][1].lat) * M_PER_DEG];
    expect(east).toBeCloseTo(750, 0); expect(north).toBeCloseTo(750, 0); expect(east / north).toBeCloseTo(1, 2);
    const coords = Array.from(projectShareTrace(hi, 200, 200, 20)[0].matchAll(/[ML]([\d.-]+) ([\d.-]+)/g), (m) => [+m[1], +m[2]]);
    expect(coords).toHaveLength(3);
    const [w, h] = [coords[1][0] - coords[0][0], coords[1][1] - coords[2][1]];
    expect(Math.min(w, h)).toBeGreaterThan(0); expect(w / h).toBeCloseTo(1, 2);
    const dl = path({ lat: 10.0, lon: 179.995 }, [[0, 0], [700, 0], [1400, 0], [2000, 0], [2000, 1000]]);
    expect(dl[0].lon).toBeGreaterThan(179); expect(dl.at(-1)!.lon).toBeLessThan(-179);
    const dlRes = trace(dl);
    expect(dlRes).toHaveLength(1); expect(tLen(dlRes)).toBeCloseTo(2500, 0);
    const dlBox = bbox(dlRes);
    expect((dlBox.maxLon - dlBox.minLon) * M_PER_DEG).toBeCloseTo(1750, 0);
    expect((dlBox.maxLat - dlBox.minLat) * M_PER_DEG).toBeCloseTo(750, 0);
  });
});
describe("private route interchange", () => {
  const sample = exampleTrack();
  const [a, b] = sample.segments[0];
  const workout = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  it("normalizes Apple workout ID, rejects undeclared fields, enforces 10k cap, summarizes, and wraps date line", () => {
    const apple = { ...sample, source: "healthkit", id: sample.id.toUpperCase() };
    expect([trackSchema.parse(apple).id, trackSchema.safeParse({ ...apple, notes: "personal" }).success,
      trackSchema.safeParse({ ...apple, segments: [[a, { ...b, accuracy: 5 }]] }).success]).toEqual([sample.id, false, false]);
    const values = Array.from({ length: 10_001 }, (_, i) => ({ ...a, at: new Date(Date.parse(a.at) + i * 50).toISOString() }));
    const input = { ...sample, segments: [values.slice(0, 5000), values.slice(5000, -1)] };
    expect(trackSchema.safeParse(input).success).toBe(true);
    input.segments[1].push(values[10_000]);
    const [c, d] = sample.segments[1];
    const route = trackSchema.parse({ ...sample, segments: [
      [{ ...a, lat: 0, lon: 0 }, { ...b, lat: 0, lon: 0.001 }],
      [{ ...c, lat: 0, lon: 100 }, { ...d, lat: 0, lon: 100.001 }]] });
    const summary = trackSummary(route, workout);
    expect([trackSchema.safeParse(input).success, summary, "segments" in summary, trackSummarySchema.parse(summary),
      trackSummarySchema.safeParse({ ...summary, segments: route.segments }).success])
      .toEqual([false, expect.objectContaining({ distanceM: 222, pointCount: 4, segmentCount: 2, workoutId: workout }),
        false, summary, false]);
    expect(distanceMeters({ lat: 0, lon: 179.999 }, { lat: 0, lon: -179.999 })).toBeCloseTo(222.39, 1);
  });
  it.each([
    { version: 2 }, { id: "bad" }, { source: "manual" }, { sport: "lift" }, { tz: "Wrong/Zone" },
    { start: sample.end }, { start: b.at }, { end: b.at }, { end: "2026-12-14T17:00:00Z" },
    { start: "2026-12-12T16:00:00" }, { start: "2026-12-13T15:00:00+23:00" }, { segments: [] }, { segments: [[a]] },
    { segments: [[a, a]] }, { segments: [[b, a]] }, { segments: [[a, b], [a, b]] },
    { segments: [[a, { ...b, lat: 90.01 }]] }, { segments: [[a, { ...b, lon: -181 }]] },
    { segments: [[a, { ...b, lat: NaN }]] }, { segments: [[a, { ...b, at: "yesterday" }]] },
  ])("rejects invalid track %i", (patch) => { expect(trackSchema.safeParse({ ...sample, ...patch }).success).toBe(false); });
});
describe("splits of a route", () => {
  /** Points as metres north and seconds since the start. */
  const route = (...segments: [number, number][][]): Track["segments"] => segments.map((s) => s.map(([metres, seconds]) =>
    ({ lat: metres / M_PER_DEG, lon: 0, at: new Date(Date.UTC(2026, 11, 13, 8) + seconds * 1000).toISOString() })));
  const splits = (segments: Track["segments"], every = 1000) => trackSplits(segments, every).map((s) => [Math.round(s.metres), Math.round(s.ms) / 1000, s.partial]);
  it("cuts between two points where the distance says so, and marks a last part that is not a whole one", () => {
    expect(splits(route([[0, 0], [2500, 750]]))).toEqual([[1000, 300, false], [1000, 300, false], [500, 150, true]]);
    expect(splits(route([[0, 0], [600, 180], [1400, 500], [2000, 620]]))).toEqual([[1000, 340, false], [1000, 280, false]]);
    expect(splits(route([[0, 0], [2414.016, 900]]), 1609.344)).toEqual([[1609, 600, false], [805, 300, true]]);
  });
  it("counts neither the time of a pause nor the line across it", () => {
    const paused = route([[0, 0], [600, 180]], [[900, 780], [1500, 1020]]);
    expect(splits(paused)).toEqual([[1000, 340, false], [200, 80, true]]); // 600 m in 3:00, and 400 of the next 600 m, which took 4:00.
    expect(movingMs(paused)).toBe(420_000); expect(splits(route([[0, 0], [1000, 300]], [[1000, 900], [2000, 1200]]))).toEqual([[1000, 300, false], [1000, 300, false]]);
  });
  it("counts time and distance between two points far apart in one segment, and time on the spot", () => {
    expect(splits(route([[0, 0], [100, 30], [100, 90], [1900, 630], [2000, 660]]))).toEqual([[1000, 360, false], [1000, 300, false]]);
  });
  it("makes no part of a few metres over the mark, and no partial of a few short of it", () => {
    expect([2004, 1996, 2006, 1994].map((m) => splits(route([[0, 0], [m, 600]])).map(([metres, , partial]) => [metres, partial]))).toEqual([
      [[1000, false], [1000, false]], [[1000, false], [996, false]], [[1000, false], [1000, false], [6, true]], [[1000, false], [994, true]]]);
    expect(splits(route([[5, 0], [5, 60]]))).toEqual([]);
  });
  it("adds up to the whole route", () => {
    const { segments } = exampleTrack(), all = trackSplits(segments, 1000), sum = (key: "metres" | "ms") => all.reduce((n, s) => n + s[key], 0);
    expect(sum("ms")).toBeCloseTo(movingMs(segments), 3); expect(Math.round(sum("metres"))).toBe(trackSummary(exampleTrack(), "w").distanceM);
  });
});
