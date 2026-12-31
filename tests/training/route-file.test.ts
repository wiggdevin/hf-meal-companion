// @vitest-environment jsdom
/** GPX and TCX files as private routes. Every route here is made up, in the open sea off the west of Africa. */
import { describe, expect, it } from "vitest";
import { parseRouteFile, type RouteDraft } from "@/lib/training/route-file";
import { MAX_POINTS, MAX_SEGMENTS, trackSchema, trackSummary } from "@/lib/training/track";

/** Seconds from the start, and metres east and north. */
type P = [at: number, east: number, north?: number];
const T0 = Date.UTC(2025, 5, 14, 6), NOW = Date.UTC(2025, 5, 20), DEG = 111_194.93; // One degree on the app's globe.
const time = (s: number) => new Date(T0 + s * 1000).toISOString().replace(".000", "");
const place = ([, east, north = 0]: P) => ({ lat: 0.5 + north / DEG, lon: 0.5 + east / DEG });
const trkpt = (p: P, timed = true) => `<trkpt lat="${place(p).lat}" lon="${place(p).lon}"><ele>1</ele>${timed ? `<time>${time(p[0])}</time>` : ""}<extensions><hr>140</hr></extensions></trkpt>`;
const trk = (type: string, ...segs: P[][]) => `<trk><name>Made up</name>${type && `<type>${type}</type>`}${segs.map((s) => `<trkseg>${s.map((p) => trkpt(p)).join("")}</trkseg>`).join("")}</trk>`;
const gpx = (...inner: string[]) => `<?xml version="1.0"?><gpx version="1.1" creator="test" xmlns="http://www.topografix.com/GPX/1/1"><metadata><time>${time(0)}</time></metadata>${inner.join("")}</gpx>`;
const trackpoint = (p: P) => `<Trackpoint><Time>${time(p[0])}</Time><Position><LatitudeDegrees>${place(p).lat}</LatitudeDegrees><LongitudeDegrees>${place(p).lon}</LongitudeDegrees></Position><DistanceMeters>1</DistanceMeters></Trackpoint>`;
const lap = (...tracks: P[][]) => `<Lap StartTime="${time(0)}"><TotalTimeSeconds>1</TotalTimeSeconds>${tracks.map((t) => `<Track>${t.map(trackpoint).join("")}</Track>`).join("")}</Lap>`;
const activity = (sport: string, ...laps: string[]) => `<Activity Sport="${sport}"><Id>${time(0)}</Id>${laps.join("")}</Activity>`;
const tcx = (inner: string) => `<?xml version="1.0"?><TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2">${inner}</TrainingCenterDatabase>`;
/** 3 metres a second to the east. */
const run = (from: number, to: number, every = 5): P[] => Array.from({ length: Math.floor((to - from) / every) + 1 }, (_, i) => [from + i * every, 3 * (from + i * every)]);

const read = async (text: string) => {
  const got = await parseRouteFile(text, NOW); if (!got.ok) throw new Error(got.message);
  expect(trackSchema.safeParse({ ...got.track, sport: got.track.sport ?? "run" }).error).toBeUndefined(); return got;
};
const track = async (text: string) => (await read(text)).track;
const why = async (text: string) => { const got = await parseRouteFile(text, NOW); return got.ok ? "read" : got.message; };
const metres = (t: RouteDraft) => trackSummary({ ...t, sport: "run" }, t.id).distanceM;
const sizes = (t: RouteDraft) => t.segments.map((s) => s.length);

describe("what a file holds", () => {
  it("reads a GPX run: its sport, its times in UTC, this phone's zone and the pause between two segments", async () => {
    const t = await track(gpx(trk("running", run(0, 100), run(130, 200))));
    expect(t).toMatchObject({ version: 1, source: "recorder", sport: "run", start: "2025-06-14T06:00:00.000Z", end: "2025-06-14T06:03:20.000Z",
      tz: Intl.DateTimeFormat().resolvedOptions().timeZone });
    expect(sizes(t)).toEqual([21, 15]); expect(metres(t)).toBe(510); expect(t.segments[0][1].at).toBe("2025-06-14T06:00:05.000Z");
  });
  it("reads a TCX ride: laps go on, a second track in a lap is a pause, and points without a place are left out", async () => {
    const lost = `<Trackpoint><Time>${time(0)}</Time><HeartRateBpm><Value>90</Value></HeartRateBpm></Trackpoint>`;
    const text = tcx(`<Activities>${activity("Biking", lap(run(0, 50)).replace("<Track>", `<Track>${lost}`), lap(run(50, 100), run(120, 200)))}</Activities>`);
    const t = await track(`          ${text}`); // Some exports begin with spaces.
    expect(t.sport).toBe("ride"); expect(sizes(t)).toEqual([21, 17]); expect(metres(t)).toBe(540);
  });
  it("takes a prefixed name, a time without a zone or with one, and more digits than a millisecond", async () => {
    const text = gpx(trk("running", run(0, 20))).replace(time(5), "2025-06-14T06:00:05").replace(time(10), "2025-06-14T08:00:10.1234567+02:00")
      .replace(/<(\/?)(gpx|trk|trkseg|trkpt|time|type)\b/g, "<$1g:$2").replace("xmlns=", "xmlns:g=");
    expect((await track(text)).segments[0].map((p) => p.at.slice(17))).toEqual(["00.000Z", "05.000Z", "10.123Z", "15.000Z", "20.000Z"]);
  });
  it("knows a run and a ride by the words of many apps, asks where the file does not say, and takes no other sport", async () => {
    const sport = async (type: string) => (await track(gpx(trk(type, run(0, 60))))).sport;
    for (const word of ["running", "Run", "trail_running", "TrailRun", "treadmill_running"]) expect([word, await sport(word)]).toEqual([word, "run"]);
    for (const word of ["cycling", "Biking", "road_biking", "GravelRide", "virtual_ride"]) expect([word, await sport(word)]).toEqual([word, "ride"]);
    for (const word of ["", "9", "Other", "mtb"]) expect([word, await sport(word)]).toEqual([word, null]);
    for (const word of ["walking", "Hike", "open_water_swimming"]) expect(await why(gpx(trk(word, run(0, 60))))).toMatch(/another sport/);
    expect((await track(tcx(`<Activities>${activity("Other", lap(run(0, 60)))}</Activities>`))).sport).toBeNull();
  });
});

describe("the id of a file", () => {
  it("comes from its points: the same for the same recording, whatever its name, sport or format, and another for another one", async () => {
    const text = gpx(trk("running", run(0, 100))), { id } = await track(text);
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    const same = [text, text.replace("Made up", "Renamed"), gpx(trk("", run(0, 100))), tcx(`<Activities>${activity("Running", lap(run(0, 100)))}</Activities>`)];
    for (const one of same) expect((await track(one)).id).toBe(id);
    for (const one of [run(0, 105), run(1, 101)]) expect((await track(gpx(trk("running", one)))).id).not.toBe(id);
  });
});

describe("files that are no recording of one run or ride", () => {
  it("says that a planned route is one, in both formats", async () => {
    const bare = run(0, 60).map((p) => trkpt(p, false)).join("");
    const oneTime = run(0, 60).map(([, east]): P => [0, east]); // Some planners write the same time for every point.
    const plans = [gpx(trk("running", oneTime)), gpx(`<rte>${bare.replaceAll("trkpt", "rtept")}</rte>`), gpx(`<trk><trkseg>${bare}</trkseg></trk>`), gpx(`<trk><trkseg>${trkpt([0, 0])}${trkpt([600, 9])}${bare}</trkseg></trk>`),
      tcx(`<Courses><Course><Name>Loop</Name><Track>${run(0, 60).map(trackpoint).join("")}</Track></Course></Courses>`)];
    for (const text of plans) expect(await why(text)).toMatch(/planned route, not a recording/);
    expect(await why(gpx(trk("running", run(30 * 86_400, 30 * 86_400 + 60))))).toMatch(/has not come yet/);
  });
  it("takes tracks that follow each other as one, and tells two activities apart", async () => {
    const [first, soon, later] = [run(0, 100), run(700, 800), run(8000, 8100)];
    expect(sizes(await track(gpx(trk("running", soon), trk("running", first))))).toEqual([21, 21]);
    for (const text of [gpx(trk("running", first), trk("running", later)), gpx(trk("running", first), trk("cycling", soon)), gpx(trk("running", first), trk("running", run(50, 150))),
      tcx(`<Activities>${activity("Running", lap(first))}${activity("Running", lap(soon))}</Activities>`)]) expect(await why(text)).toMatch(/more than one activity/);
  });
  it("says so when there is no GPS, or more than a day of it", async () => {
    const indoors = `<Lap><Track>${run(0, 60).map(([s]) => `<Trackpoint><Time>${time(s)}</Time></Trackpoint>`).join("")}</Track></Lap>`;
    for (const text of [tcx(`<Activities>${activity("Running", indoors)}</Activities>`), gpx(), gpx("<wpt lat='1' lon='1'/>"), gpx(trk("running", [[0, 0]]))]) expect(await why(text)).toMatch(/no GPS route/);
    expect(await why(gpx(trk("running", run(0, 90_000, 300))))).toMatch(/longer than 24 hours/);
  });
  it("answers a broken, foreign or hostile file in plain words", async () => {
    const whole = gpx(trk("running", run(0, 60)));
    for (const text of [whole.slice(0, -20), "<gpx", "<gpx>&nope;</gpx>"]) expect(await why(text)).toMatch(/damaged or not complete/);
    const lol = `<?xml version="1.0"?><!DOCTYPE gpx [<!ENTITY a "ha"><!ENTITY b "&a;&a;&a;">]><gpx>${trk("&b;", run(0, 60))}</gpx>`;
    for (const text of [lol, "<!doctype html><html></html>", "<kml><Placemark/></kml>"]) expect(await why(text)).toBe("That is not a GPX or TCX file.");
    const odd = `<trkpt lat="" lon="0.5"><time>${time(1)}</time></trkpt><trkpt lon="0.5"/><trkpt lat="99" lon="0"><time>${time(2)}</time></trkpt><trkpt lat="0" lon="0"><time>${time(3)}</time></trkpt>`;
    expect(sizes(await track(whole.replace("<trkseg>", `<trkseg>${odd}`)))).toEqual([13]);
  });
});

describe("points as a watch writes them", () => {
  it("puts points in order, takes a time once, and leaves out one with a wrong clock", async () => {
    const points = run(0, 100), mixed = [...points.slice(10), points[3], ...points.slice(0, 10)], wrong: P = [-900_000_000, 5];
    const [clean, other] = [await track(gpx(trk("running", points))), await track(gpx(trk("running", mixed)))];
    expect(other).toEqual(clean); expect((await track(gpx(trk("running", [wrong, ...points])))).segments).toEqual(clean.segments);
  });
  it("takes a long stop for a pause, and a lost signal or a watch that writes seldom for the way", async () => {
    const moved = (by: number, wait: number): P[] => [...run(0, 100), ...run(0, 100).map(([s, east]): P => [100 + wait + s, 300 + by + east])];
    const cut = async (points: P[]) => { const t = await track(gpx(trk("running", points))); return [t.segments.length, metres(t)]; };
    expect(await cut(moved(20, 300))).toEqual([2, 600]); // Stood still for five minutes.
    expect(await cut(moved(20, 40))).toEqual([1, 620]); // A red light.
    expect(await cut(moved(600, 180))).toEqual([1, 1200]); // A tunnel.
    expect(await cut(moved(9000, 1500))).toEqual([2, 600]); // A ferry.
    expect(await cut(run(0, 3600, 90))).toEqual([1, 10800]);
  });
  it("thins a long recording evenly and keeps its distance, its ends and its pause", async () => {
    const winding = (from: number, n: number): P[] => Array.from({ length: n }, (_, i) => [from + i, 2.5 * (from + i), 40 * Math.sin((from + i) / 25)]);
    const parts = [winding(0, 16_000), winding(17_000, 8_000)], got = await read(gpx(trk("running", ...parts))), t = got.track, kept = sizes(t);
    expect(got.points).toBe(24_000); expect(kept[0] + kept[1]).toBeLessThanOrEqual(MAX_POINTS); expect(kept[0] + kept[1]).toBeGreaterThan(MAX_POINTS - 5);
    expect(kept[0] / kept[1]).toBeCloseTo(2, 1); expect([t.start, t.segments[0].at(-1)!.at, t.segments[1][0].at, t.end]).toEqual([0, 15_999, 17_000, 24_999].map((s) => new Date(T0 + s * 1000).toISOString()));
    const steps = t.segments.flatMap((s) => s.slice(1).map((p, i) => Date.parse(p.at) - Date.parse(s[i].at))); expect(Math.max(...steps)).toBeLessThanOrEqual(3000);
    const real = parts.flatMap((s) => s.slice(1).map((p, i) => Math.hypot(p[1] - s[i][1], p[2]! - s[i][2]!))).reduce((a, b) => a + b, 0);
    expect(Math.abs(metres(t) - real) / real).toBeLessThan(0.002);
  });
  it("keeps the longest pauses where a route cannot hold them all", async () => {
    const stops = Array.from({ length: 200 }, (_, i) => run(i * 100, i * 100 + (i % 2 ? 60 : 80))), t = await track(gpx(trk("cycling", ...stops)));
    expect(t.segments).toHaveLength(MAX_SEGMENTS); expect(sizes(t).reduce((a, b) => a + b)).toBe(3000);
    const waits = t.segments.slice(1).map((s, i) => Date.parse(s[0].at) - Date.parse(t.segments[i].at(-1)!.at)); expect(waits.filter((w) => w === 40_000)).toHaveLength(99);
  });
});
