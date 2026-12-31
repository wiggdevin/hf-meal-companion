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

export function exampleTrack(): Track {
  const at = (i: number) => new Date(Date.UTC(2026, 11, 12, 16, 0, 8 * i)).toISOString();
  const points = Array.from({ length: 121 }, (_, i) => ({ lat: Number((0.003 * Math.sin(i / 10)).toFixed(6)), lon: i * 0.00019, at: at(i) }));
  return { version: 1, source: "recorder", id: "6f14af1f-ac0b-4c65-8754-989db9191572", sport: "run", start: at(0), end: at(121), tz: "UTC", segments: [points.slice(0, 55), points.slice(65)] };
}
