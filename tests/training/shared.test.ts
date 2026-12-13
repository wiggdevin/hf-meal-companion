/** JADOS 05a: what the screens work out from stored times. Pure, no clock but the one given. Synthetic data only. */
import { describe, expect, it } from "vitest";
import { ianaTimeZoneSchema, MAX_WORKOUT_KCAL } from "@/lib/health/contract";
import { MAX_WORKOUT_MINUTES } from "@/lib/health/workouts";
import { pastInstantAt } from "@/lib/training/past-instant";
import { trainingStartSchema } from "@/lib/training/schema";
import { MAX_SESSION_KCAL, MAX_SESSION_MINUTES, restRemainingMs } from "@/lib/training/shared";

describe("rest that is left", () => {
  const rest = { setId: null, startedAt: "2027-03-10T18:10:00.000Z", endsAt: "2027-03-10T18:11:30.000Z", seconds: 90 };
  it.each([
    ["at the start", "2027-03-10T18:10:00.000Z", 90],
    ["half way", "2027-03-10T18:10:45.000Z", 45],
    ["when it is over", "2027-03-10T18:30:00.000Z", 0],
    ["after the clock was set back", "2027-03-10T18:05:00.000Z", 90],
  ])("%s", (_name, now, seconds) => {
    expect(restRemainingMs({ rest }, new Date(now))).toBe(seconds * 1000);
  });
});

describe("the instant meant by a clock time of something that is over", () => {
  const NY = "America/New_York";
  it.each([
    ["twice that night, both over", "2027-11-07", "01:30", NY, "2027-11-07T15:00:00Z", "2027-11-07T06:30:00.000Z"],
    ["twice, the second is now", "2027-11-07", "01:30", NY, "2027-11-07T06:30:00Z", "2027-11-07T06:30:00.000Z"],
    ["twice, the second has not come", "2027-11-07", "01:30", NY, "2027-11-07T06:29:59Z", "2027-11-07T05:30:00.000Z"],
    ["once", "2027-11-07", "04:30", NY, "2027-11-07T15:00:00Z", "2027-11-07T09:30:00.000Z"],
    ["twice, half an hour apart", "2027-04-04", "01:45", "Australia/Lord_Howe", "2027-04-05T00:00:00Z", "2027-04-03T15:15:00.000Z"],
    ["still to come", "2027-11-08", "04:30", NY, "2027-11-07T15:00:00Z", "2027-11-08T09:30:00.000Z"],
  ])("%s", (_name, date, time, tz, now, instant) => {
    expect(pastInstantAt(date, time, tz, new Date(now))?.toISOString()).toBe(instant);
  });
  it("is nothing for what is not a time", () => {
    expect(pastInstantAt("2027-11-07", "", NY, new Date("2027-11-07T15:00:00Z"))).toBeNull();
  });
});

/** A finished session lands as a workout, so it may not hold what a workout can't. */
describe("the rules it has in common with a workout", () => {
  it("the limits are the same", () => {
    expect([MAX_SESSION_MINUTES, MAX_SESSION_KCAL]).toEqual([MAX_WORKOUT_MINUTES, MAX_WORKOUT_KCAL]);
  });
  it.each(["America/New_York", "UTC", "Australia/Lord_Howe", "+05:30", "", " ", "New York", "Mars/Base", "x".repeat(65), null])(
    "the time zone %j is taken by both or by neither", (tz) => {
      const start = { id: "0b7c2f5e-6f0e-4c9b-9a55-0d5b1c7f6a11", kind: "lift", origin: "web", startedAt: "2027-03-10T18:00:00.000Z" };
      expect(trainingStartSchema.safeParse({ ...start, tz }).success).toBe(ianaTimeZoneSchema.safeParse(tz).success);
    });
});
