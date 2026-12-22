import { describe, expect, it } from "vitest";
import { lastNight, nightMinutes, typedNights } from "@/lib/health/night";

const TZ = "America/New_York";
const typed = (minutes: number, end: string, savedAt: string) => ({ minutes, end, savedAt, start: new Date(Date.parse(end) - minutes * 60_000).toISOString() });
const filed = (...t: ReturnType<typeof typed>[]) => Object.fromEntries([...typedNights(t, TZ)].map(([d, n]) => [d, n.minutes]));
// 11:00Z is 7 am in New York.
type Slept = [minutes: number, end: string];
const EIGHT: Slept = [480, "2027-03-08T11:00:00Z"]; const FIVE: Slept = [300, "2027-03-08T11:00:00Z"];

describe("a night typed in by hand", () => {
  it.each<[Slept, Slept, number]>([[EIGHT, FIVE, 300], [FIVE, EIGHT, 480]])("is corrected by the latest save, on whichever side of midnight either began", (first, then, minutes) => {
    const [a, b] = [typed(...first, "2027-03-08T18:00:00Z"), typed(...then, "2027-03-08T18:05:00Z")];
    for (const order of [[a, b], [b, a]]) expect(filed(...order)).toEqual({ "2027-03-07": minutes });
  });
  it("is filed under the evening before the morning it ended, where the person is", () => {
    expect(filed(typed(300, "2027-03-07T12:00:00Z", "2027-03-07T13:00:00Z"), typed(420, "2027-03-08T11:00:00Z", "2027-03-08T12:00:00Z"))).toEqual({ "2027-03-06": 300, "2027-03-07": 420 });
    expect(filed(typed(330, "2027-03-08T03:00:00Z", "2027-03-08T12:00:00Z"))).toEqual({ "2027-03-06": 330 }); // Still the 7th there.
  });
  it("is not replaced by an afternoon nap, which stands only when there is no night", () => {
    const nap = typed(60, "2027-03-08T20:00:00Z", "2027-03-08T21:00:00Z");
    for (const order of [[nap, typed(...EIGHT, "2027-03-08T12:00:00Z")], [typed(...EIGHT, "2027-03-08T12:00:00Z"), nap]]) expect(filed(...order)).toEqual({ "2027-03-07": 480 });
    expect(filed(nap)).toEqual({ "2027-03-07": 60 });
  });
});
describe("last night", () => {
  const night = (date: string, minutes: number | null, manual: number | null = null) => ({ date, minutes, manual: manual === null ? null : { minutes: manual } });
  it.each([
    ["the evening before, over one that began after midnight", [night("2027-03-08", 400), night("2027-03-07", 300)], 300],
    ["a measured one over a typed one", [night("2027-03-07", 450, 300)], 450],
    ["a typed one when nothing measured it", [night("2027-03-07", null, 330)], 330],
    ["one that began after midnight", [night("2027-03-08", 310), night("2027-03-07", null)], 310],
    ["nothing older", [night("2027-03-06", null, 460)], null],
  ])("is %s", (_, nights, minutes) => { expect(nightMinutes(lastNight(nights, "2027-03-08") ?? undefined)).toBe(minutes); });
});
