import { describe, expect, it } from "vitest";
import { distanceMeters, exampleTrack, trackSchema, trackSummary, trackSummarySchema } from "@/lib/training/track";

const sample = exampleTrack();
const workout = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const [a, b] = sample.segments[0];

describe("private route interchange", () => {
  it("normalizes the Apple workout ID and rejects undeclared fields", () => {
    const apple = { ...sample, source: "healthkit", id: sample.id.toUpperCase() };
    expect(trackSchema.parse(apple).id).toBe(sample.id);
    expect(trackSchema.safeParse({ ...apple, notes: "personal" }).success).toBe(false);
    expect(trackSchema.safeParse({ ...apple, segments: [[a, { ...b, accuracy: 5 }]] }).success).toBe(false);
  });

  it.each([
    { version: 2 }, { id: "bad" }, { source: "manual" }, { sport: "lift" }, { tz: "Wrong/Zone" },
    { start: sample.end }, { start: b.at }, { end: b.at }, { end: "2026-12-14T17:00:00Z" },
    { start: "2026-12-12T16:00:00" }, { start: "2026-12-13T15:00:00+23:00" }, { segments: [] }, { segments: [[a]] },
    { segments: [[a, a]] }, { segments: [[b, a]] }, { segments: [[a, b], [a, b]] },
    { segments: [[a, { ...b, lat: 90.01 }]] }, { segments: [[a, { ...b, lon: -181 }]] },
    { segments: [[a, { ...b, lat: NaN }]] }, { segments: [[a, { ...b, at: "yesterday" }]] },
  ])("rejects invalid track %i", (patch) => {
    expect(trackSchema.safeParse({ ...sample, ...patch }).success).toBe(false);
  });

  it("accepts 10,000 ordered points and refuses one more across two segments", () => {
    const values = Array.from({ length: 10_001 }, (_, i) =>
      ({ ...a, at: new Date(Date.parse(a.at) + i * 50).toISOString() }));
    const input = { ...sample, segments: [values.slice(0, 5000), values.slice(5000, -1)] };
    expect(trackSchema.safeParse(input).success).toBe(true);
    input.segments[1].push(values[10_000]);
    expect(trackSchema.safeParse(input).success).toBe(false);
  });

  it("omits the paused jump and all positions from summaries", () => {
    const [c, d] = sample.segments[1];
    const route = trackSchema.parse({ ...sample, segments: [
      [{ ...a, lat: 0, lon: 0 }, { ...b, lat: 0, lon: 0.001 }],
      [{ ...c, lat: 0, lon: 100 }, { ...d, lat: 0, lon: 100.001 }],
    ] });
    const summary = trackSummary(route, workout);
    expect(summary).toMatchObject({ distanceM: 222, pointCount: 4, segmentCount: 2, workoutId: workout });
    expect(summary).not.toHaveProperty("segments");
    expect(trackSummarySchema.parse(summary)).toEqual(summary);
    expect(trackSummarySchema.safeParse({ ...summary, segments: route.segments }).success).toBe(false);
  });

  it("takes the short way across the date line", () => {
    expect(distanceMeters({ lat: 0, lon: 179.999 }, { lat: 0, lon: -179.999 })).toBeCloseTo(222.39, 1);
  });
});
