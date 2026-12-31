// A GPX or TCX file of another app or a watch as a private route. It is read on the phone, and this loads only when such a file is picked.
import { uuidV5 } from "@/lib/foods/uuid5";
import { sportOf } from "@/lib/training/logged";
import { distanceMeters, MAX_POINTS, MAX_SEGMENTS, type Track } from "@/lib/training/track";
import type { TrackParseError } from "@/lib/training/tracks-client";

/** Null where the file does not say what sport it was: only the person knows. */
export type RouteDraft = Track | (Omit<Track, "sport"> & { sport: null });
export type RouteFileResult = { ok: true; track: RouteDraft; /** How many points the file has, where the route keeps fewer. */ points?: number }
  | { ok: false; error: TrackParseError; message: string };
type Point = { lat: number; lon: number; ms: number };
/** `parts` are what the file itself keeps apart: a pause, or a signal that was lost. */
type Activity = { said: string; parts: Point[][] };
type Placed = Point & { part: Point[] };

const [MINUTE, HOUR] = [60_000, 3_600_000];
/** An imported route gets its id from its points, in this namespace. Never change it, or a file imported again makes a second route. */
const NAMESPACE = "0b7f4c52-6f0e-4d0b-9a53-2f6c1d8e7a94";
const FORMAT = "That is not a GPX or TCX file.";
const DAMAGED = "That file is damaged or not complete. Export it again and try once more.";
const NO_ROUTE = "That file has no GPS route in it. For a run or ride indoors, use Log run or Log ride.";
const PLANNED = "That file is a planned route, not a recording. It does not say when you were where. Choose the file of a run or ride that you did.";
const FUTURE = "That file is from a time that has not come yet, so it is not a recording. Choose the file of a run or ride that you did.";
const SEVERAL = "That file has more than one activity in it. Export each one as its own file.";
const OTHER_SPORT = "That file is from another sport. Only a run or a ride can be saved here.";
const TOO_LONG = "That recording is longer than 24 hours. Only shorter ones can be saved.";

const all = (el: Element, name: string) => [...el.getElementsByTagNameNS("*", name)];
function kid(el: Element | null, name: string): Element | null {
  for (let c = el?.firstElementChild; c; c = c.nextElementSibling) if (c.localName === name) return c;
  return null;
}
const textOf = (el: Element | null, name: string) => kid(el, name)?.textContent?.trim() ?? "";
const numberOf = (text: string | null) => (text?.trim() ? Number(text) : NaN);
/** Both formats keep UTC, so a time that names no zone is UTC too. NaN where there is no time. */
function timeOf(text: string): number {
  const m = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(\.\d{1,3})?\d*(Z|[+-]\d\d:\d\d)?$/i.exec(text);
  return m ? Date.parse(`${m[1]}${m[2] ?? ""}${m[3] ?? "Z"}`) : NaN;
}
const readGpx = (root: Element): Activity[] => all(root, "trk").map((trk) => ({ said: textOf(trk, "type"),
  parts: all(trk, "trkseg").map((seg) => all(seg, "trkpt").map((p) =>
    ({ lat: numberOf(p.getAttribute("lat")), lon: numberOf(p.getAttribute("lon")), ms: timeOf(textOf(p, "time")) }))) }));
const readTcx = (root: Element): Activity[] => all(root, "Activity").map((activity) => {
  const parts: Point[][] = [];
  for (const lap of all(activity, "Lap")) all(lap, "Track").forEach((track, i) => {
    const points = all(track, "Trackpoint").map((p) => {
      const at = kid(p, "Position");
      return { lat: numberOf(textOf(at, "LatitudeDegrees")), lon: numberOf(textOf(at, "LongitudeDegrees")), ms: timeOf(textOf(p, "Time")) };
    });
    const before = i === 0 ? parts.at(-1) : undefined; // A new lap is no pause. A second track in one lap is.
    if (before) for (const p of points) before.push(p); else parts.push(points);
  });
  return { said: activity.getAttribute("Sport") ?? "", parts };
});
/** A place on Earth. A watch writes 0, 0 before it knows where it is. */
const isPlace = (p: Point) => Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180 && (p.lat !== 0 || p.lon !== 0);
/** Several tracks in one file are one recording where each goes on within the hour after the one before it. */
const isOne = (tracks: readonly Point[][]) => tracks.every((t, i) => {
  const gap = i === 0 ? 0 : t[0].ms - tracks[i - 1].at(-1)!.ms; return gap >= 0 && gap <= HOUR;
});

/** The stretches between the pauses. Many apps write a pause only as a long time between two points. Where the person moved on meanwhile, the
 *  signal was lost and the way counts, up to ten minutes: longer than that is a ferry or a train. Long goes by how often the watch wrote. */
function stretches(points: readonly Placed[]): Placed[][] {
  const steps = points.slice(1).map((p, i) => p.ms - points[i].ms).sort((a, b) => a - b), long = Math.max(MINUTE, 10 * steps[steps.length >> 1]);
  const out: Placed[][] = [];
  points.forEach((p, i) => {
    const before = points[i - 1], gap = before && p.ms - before.ms;
    if (!before || p.part !== before.part || (gap > long && (gap > 10 * MINUTE || distanceMeters(before, p) < gap / 1000))) out.push([p]);
    else out.at(-1)!.push(p);
  });
  return joinShortest(out.filter((s) => s.length > 1)); // No way leads to a single point.
}
/** A route holds only so many stretches. Where there are more, the shortest pauses do not count as one. */
function joinShortest(parts: Placed[][]): Placed[][] {
  const pauses = parts.slice(1).map((p, i) => ({ at: i + 1, ms: p[0].ms - parts[i].at(-1)!.ms })).sort((a, b) => b.ms - a.ms);
  const kept = new Set(pauses.slice(0, MAX_SEGMENTS - 1).map((x) => x.at)), out: Placed[][] = [];
  parts.forEach((part, i) => { if (i === 0 || kept.has(i)) out.push(part); else for (const p of part) out.at(-1)!.push(p); });
  return out;
}
/** Drops points evenly until a route can hold them. Both ends of every stretch stay. */
function thin(parts: Placed[][], total: number): Placed[][] {
  if (total <= MAX_POINTS) return parts;
  const ends = 2 * parts.length;
  return parts.map((part) => {
    const keep = 2 + Math.floor((part.length - 2) * (MAX_POINTS - ends) / (total - ends));
    return Array.from({ length: keep }, (_, i) => part[Math.floor(i * (part.length - 1) / (keep - 1))]);
  });
}

export async function parseRouteFile(text: string, now = Date.now()): Promise<RouteFileResult> {
  const refuse = (message: string) => ({ ok: false as const, error: "invalid_track" as const, message });
  // Neither format declares a document type, and one that is declared can blow a few lines up to gigabytes.
  if (/<!(?:DOCTYPE|ENTITY)/i.test(text)) return refuse(FORMAT);
  // Some exports begin with spaces, which XML does not allow.
  const root = new DOMParser().parseFromString(text.trim(), "application/xml").documentElement;
  if (root.localName === "parsererror" || all(root, "parsererror").length > 0) return refuse(DAMAGED);
  const isTcx = root.localName === "TrainingCenterDatabase";
  if (!isTcx && root.localName !== "gpx") return refuse(FORMAT);

  let [places, timed] = [0, 0];
  const found = (isTcx ? readTcx(root) : readGpx(root)).flatMap(({ said, parts }) => {
    const placed = parts.flatMap((part) => part.filter(isPlace).map((p): Placed => ({ ...p, part })));
    const points = placed.filter((p) => !Number.isNaN(p.ms)).sort((a, b) => a.ms - b.ms);
    places += placed.length; timed += points.length;
    // "trail_running" and "TrailRun" are two words each.
    return points.length > 1 ? [{ sport: sportOf(said.replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2")), points }] : [];
  }).sort((a, b) => a.points[0].ms - b.points[0].ms);
  if (places > 0 ? timed < places / 2 : all(root, isTcx ? "Course" : "rtept").length > 0) return refuse(PLANNED);
  if (found.length === 0) return refuse(NO_ROUTE);
  const sports = new Set(found.map((f) => f.sport)), [sport] = sports;
  if (sports.size > 1 || (isTcx && found.length > 1) || !isOne(found.map((f) => f.points))) return refuse(SEVERAL);
  if (sport !== undefined && sport !== "run" && sport !== "ride") return refuse(OTHER_SPORT);

  const points = found.flatMap((f) => f.points).filter((p, i, list) => i === 0 || p.ms > list[i - 1].ms), parts = stretches(points);
  if (parts.length === 0) return refuse(points.length === 1 ? PLANNED : NO_ROUTE); // One time for every point is no recording either.
  const from = parts[0][0].ms, to = parts.at(-1)!.at(-1)!.ms, total = parts.reduce((n, s) => n + s.length, 0);
  if (to > now + HOUR) return refuse(FUTURE);
  if (to - from > 24 * HOUR) return refuse(TOO_LONG);
  const at = (ms: number) => new Date(ms).toISOString();
  const track: RouteDraft = {
    version: 1, source: "recorder", id: await uuidV5(NAMESPACE, points.map((p) => `${p.lat},${p.lon},${p.ms}`).join(";")), sport: sport ?? null,
    start: at(from), end: at(to), tz: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    segments: thin(parts, total).map((part) => part.map(({ lat, lon, ms }) => ({ lat, lon, at: at(ms) }))),
  };
  return { ok: true, track, ...(total > MAX_POINTS ? { points: total } : {}) };
}
