// Private workout route file format shared with the iPhone recorder; pauses split segments.
import { z } from "zod";
import { distanceMeters } from "@/lib/training/share-trace";
import { dateInZone } from "@/lib/zoned-time";

export { distanceMeters };
export const MAX_TRACK_BYTES = 2 * 1024 * 1024;
export const [MAX_POINTS, MAX_SEGMENTS] = [10_000, 128];
const id = z.uuid().transform((s) => s.toLowerCase());
const instant = z.iso.datetime({ offset: true }).max(40)
  .refine((s) => /(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/.test(s))
  .refine((s) => Date.parse(s) >= Date.parse("0001-01-01T00:00:00Z") && Date.parse(s) < Date.parse("+010000-01-01T00:00:00Z"));
const point = z.strictObject({ lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180), at: instant });
const identity = {
  version: z.literal(1), source: z.enum(["recorder", "healthkit"]), id, sport: z.enum(["run", "ride"]),
  start: instant, end: instant, tz: z.string().min(1).max(64).refine((tz) => dateInZone(new Date(0), tz) !== null),
};
const validWindow = ({ start, end }: { start: string; end: string }) => {
  const duration = Date.parse(end) - Date.parse(start);
  return duration > 0 && duration <= 86_400_000;
};

export const trackSchema = z.strictObject({
  ...identity, segments: z.array(z.array(point).min(2).max(MAX_POINTS)).min(1).max(MAX_SEGMENTS),
}).refine(validWindow).refine(({ start, end, segments }) => {
  const until = Date.parse(end);
  let [previous, count] = [Date.parse(start) - 1, 0];
  for (const segment of segments) {
    if ((count += segment.length) > MAX_POINTS) return false;
    for (const sample of segment) {
      const at = Date.parse(sample.at);
      if (at <= previous || at > until) return false;
      previous = at;
    }
  }
  return true;
}, "Points must be in time order and inside this workout.");

export const trackSummarySchema = z.strictObject({
  ...identity, workoutId: id, distanceM: z.number().nonnegative(),
  pointCount: z.int().min(2).max(MAX_POINTS), segmentCount: z.int().min(1).max(MAX_SEGMENTS),
}).refine(validWindow).refine((s) => s.pointCount >= 2 * s.segmentCount);

export type Track = z.infer<typeof trackSchema>;
export type TrackSummary = z.infer<typeof trackSummarySchema>;

export function trackSummary(track: Track, workoutId: string): TrackSummary {
  let [distance, pointCount] = [0, 0];
  for (const segment of track.segments) {
    pointCount += segment.length;
    for (let i = 1; i < segment.length; i++) distance += distanceMeters(segment[i - 1], segment[i]);
  }
  const { version, source, id, sport, start, end, tz } = track;
  return { version, source, id, sport, start, end, tz, workoutId, distanceM: Math.round(distance), pointCount, segmentCount: track.segments.length };
}

/** Time on the way. A gap is what lies between two segments: a pause, for which the route has no points. Its time counts nowhere, and
 *  neither does the line across it (`trackSummary`). Two points far apart in one segment are no gap: their time and their distance count. */
export const movingMs = (segments: Track["segments"]): number =>
  segments.reduce((sum, s) => sum + Date.parse(s.at(-1)!.at) - Date.parse(s[0].at), 0);

export type Split = { metres: number; ms: number; /** The last one, where it ends before its mark. */ partial: boolean };
/** The time on the way of every `every` metres. A mark between two points is passed when the distance says so. Only for a route that has a
 *  pace: one that jumps around the world would have millions of them. */
export function trackSplits(segments: Track["segments"], every: number): Split[] {
  const splits: Split[] = [];
  let [metres, ms] = [0, 0];
  for (const segment of segments) for (let i = 1; i < segment.length; i++) {
    const length = distanceMeters(segment[i - 1], segment[i]), time = Date.parse(segment[i].at) - Date.parse(segment[i - 1].at);
    let left = length;
    for (let need = every - metres; left > need; need = every) {
      splits.push({ metres: every, ms: ms + time * need / length, partial: false });
      [metres, ms, left] = [0, 0, left - need];
    }
    metres += left; ms += length > 0 ? time * left / length : time;
  }
  // A part that two decimals show as nothing is none, and one that they show as a whole is whole.
  if (metres >= every * 0.005) splits.push({ metres, ms, partial: metres < every * 0.995 });
  return splits;
}

export function exampleTrack(): Track {
  const at = (i: number) => new Date(Date.UTC(2026, 11, 12, 16, 0, 8 * i)).toISOString();
  const points = Array.from({ length: 121 }, (_, i) => ({ lat: Number((0.003 * Math.sin(i / 10)).toFixed(6)), lon: i * 0.00019, at: at(i) }));
  return { version: 1, source: "recorder", id: "6f14af1f-ac0b-4c65-8754-989db9191572", sport: "run", start: at(0), end: at(121), tz: "UTC", segments: [points.slice(0, 55), points.slice(65)] };
}
