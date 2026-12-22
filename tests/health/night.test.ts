import { describe, expect, it } from "vitest";
import type { NormalizedSample } from "@/lib/health/contract";
import { localDateOf, rollUpDay } from "@/lib/health/daily";
import { filedNights, lastNight, nightMinutes, typedNights } from "@/lib/health/night";
import { addDays } from "@/lib/recipes-hub/put-in-meal";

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
describe("measured and typed nights together", () => {
  const row = (local_date: string, minutes: number | null, end = "", start = "") => ({ local_date,
    sleeps: minutes === null ? undefined : [{ minutes, end, start: start || new Date(Date.parse(end) - minutes * 60_000).toISOString(), kind: "apple_healthkit" }] });
  type Row = ReturnType<typeof row>;
  const seven = typed(420, "2027-03-08T11:00:00Z", "2027-03-08T12:00:00Z");
  it.each<[string, Row[], ReturnType<typeof typed>[], Record<string, number | null>]>([
    ["a measured night begun after midnight speaks for its morning, over a typed one", [row("2027-03-07", null), row("2027-03-08", 300, "2027-03-08T11:00:00Z")], [seven], { "2027-03-07": 300 }],
    ["two after-midnight nights in a row stay apart", [row("2027-03-07", 420, "2027-03-07T12:00:00Z"), row("2027-03-08", 300, "2027-03-08T11:00:00Z")], [], { "2027-03-06": 420, "2027-03-07": 300 }],
    ["the longest sleep of a morning speaks for it", [row("2027-03-07", 300, "2027-03-08T09:00:00Z"), row("2027-03-08", 90, "2027-03-08T16:30:00Z")], [], { "2027-03-07": 300 }],
    ["two records of the same hours are one sleep, from its earlier start", [row("2027-03-08", 330, "2027-03-08T11:00:00Z"), row("2027-03-07", 300, "2027-03-08T10:00:00Z", "2027-03-08T04:30:00Z")], [], { "2027-03-07": 300 }],
    ["a broken day sleep that ran into the afternoon is no nap", [row("2027-03-08", 300, "2027-03-08T22:30:00Z", "2027-03-08T15:30:00Z")], [typed(420, "2027-03-08T22:30:00Z", "2027-03-08T23:00:00Z")], { "2027-03-07": 300 }],
    ["a measured afternoon nap leaves the typed night standing", [row("2027-03-08", 60, "2027-03-08T20:00:00Z")], [seven], { "2027-03-07": 420 }],
    ["a measured nap leaves the measured night standing", [row("2027-03-08", 60, "2027-03-08T20:00:00Z"), row("2027-03-07", 400, "2027-03-08T11:00:00Z")], [], { "2027-03-07": 400 }],
    ["a measured nap is all there is", [row("2027-03-08", 60, "2027-03-08T20:00:00Z")], [], { "2027-03-07": 60 }],
  ])("%s", (_, days, logged, expected) => {
    expect(Object.fromEntries([...filedNights(days, logged, TZ)].map(([d, n]) => [d, nightMinutes(n)]))).toEqual(expected);
  });
});
describe("two nights that began on one date", () => {
  const slept = (start: string, end: string, kind = "apple_healthkit", device_label?: string) => ({ type: "sleep_asleep", value: (Date.parse(end) - Date.parse(start)) / 60_000, unit: "min", start_time: start, end_time: end, tz: TZ,
    vendor_sample_id: `${kind}:${start}`, source_kind: kind, device_label }) as NormalizedSample;
  // On the 7th in New York (EST): 0:30-5:30 am, 2-3:30 pm, and 11 pm-4 am.
  const early: [string, string] = ["2027-03-07T05:30:00Z", "2027-03-07T10:30:00Z"], nap: [string, string] = ["2027-03-07T19:00:00Z", "2027-03-07T20:30:00Z"], late: [string, string] = ["2027-03-08T04:00:00Z", "2027-03-08T09:00:00Z"];
  const minutes = (...samples: NormalizedSample[]) => { const day = rollUpDay(samples, TZ); return { all: day.sleep_minutes, split: day.sleeps?.length ?? 1, by: Object.fromEntries([...filedNights([day], [], TZ)].map(([d, n]) => [d, n.minutes])) }; };
  it("are told apart, whatever the day adds up to", () => {
    expect(minutes(slept(...early), slept(...late))).toEqual({ all: 600, split: 2, by: { "2027-03-06": 300, "2027-03-07": 300 } });
    expect(minutes(slept(...early), slept(...nap), slept(...late))).toEqual({ all: 690, split: 3, by: { "2027-03-06": 300, "2027-03-07": 300 } });
  });
  it("are told apart for a ring too, which keeps only the longest for the day", () => {
    expect(minutes(slept(early[0], "2027-03-07T12:30:00Z", "oura", "Oura"), slept(...late, "oura", "Oura"))).toEqual({ all: 420, split: 2, by: { "2027-03-06": 420, "2027-03-07": 300 } });
  });
  it("two whole records from a ring stay two sleeps, however close together", () => {
    expect(minutes(slept("2027-03-07T17:30:00Z", "2027-03-08T00:30:00Z", "oura", "Oura"), slept("2027-03-08T03:00:00Z", "2027-03-08T08:00:00Z", "oura", "Oura"))).toEqual({ all: 420, split: 2, by: { "2027-03-06": 420, "2027-03-07": 300 } });
  });
  it("two records of the same hours are one sleep, the ring's, with its own times", () => {
    const [ring, watch] = [slept("2027-03-07T05:30:00Z", "2027-03-07T10:30:00Z", "oura", "Oura"), slept("2027-03-07T05:00:00Z", "2027-03-07T12:00:00Z")];
    expect(minutes(watch, ring)).toMatchObject({ split: 2, by: { "2027-03-06": 300 } });
  });
  it("a ring that writes to Apple Health is not joined to the watch", () => {
    const [watch, ring] = [slept("2027-03-08T04:00:00Z", "2027-03-08T11:00:00Z", "apple_healthkit", "Apple Watch"), slept("2027-03-08T04:00:00Z", "2027-03-08T09:00:00Z", "apple_healthkit", "Oura")];
    expect(filedNights([rollUpDay([watch, ring], TZ)], [], TZ).get("2027-03-07")).toMatchObject({ minutes: 300, kind: "oura", shortest: 300 });
  });
  it("a watch's record of a night's first hours stays in evidence beside the ring's whole night", () => {
    const days = [rollUpDay([slept("2027-03-08T04:50:00Z", "2027-03-08T07:40:00Z")], TZ), rollUpDay([slept("2027-03-08T05:05:00Z", "2027-03-08T12:05:00Z", "oura", "Oura")], TZ)];
    expect(filedNights(days, [], TZ).get("2027-03-07")).toMatchObject({ minutes: 420, kind: "oura", shortest: 170 });
  });
  it("a night typed in never speaks over a measured main sleep of that morning", () => {
    let seed = 362; const rand = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n; };
    const base = Date.parse("2027-03-08T00:00:00Z"); const at = (min: number) => new Date(base + min * 60_000).toISOString();
    for (let run = 0; run < 2000; run += 1) {
      const samples = Array.from({ length: 1 + rand(3) }, () => { const start = rand(1800); const oura = rand(2) === 0;
        return slept(at(start), at(start + 30 + rand(500)), oura ? "oura" : "apple_healthkit", oura ? "Oura" : undefined); });
      const typedAt = rand(1800); const manual = typed(300 + rand(240), at(typedAt + 540), at(3000));
      const byDate = Map.groupBy(samples, (s) => localDateOf(s.start_time, TZ)); const days = [...byDate.values()].map((s) => rollUpDay(s, TZ));
      for (const [evening, n] of filedNights(days, [manual], TZ)) if (n.minutes === null) {
        const main = days.flatMap((d) => d.sleeps ?? []).filter((s) => addDays(localDateOf(s.end, TZ), -1) === evening && s.minutes >= 180);
        expect(main).toEqual([]);
      }
    }
  });
  it("the shortest record of a morning's main sleep is never lost, whichever record speaks", () => {
    let seed = 909; const rand = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n; };
    const base = Date.parse("2027-03-08T00:00:00Z"); const at = (min: number) => new Date(base + min * 60_000).toISOString();
    const hourOf = (iso: string) => Number(new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", hourCycle: "h23" }).format(new Date(iso)));
    for (let run = 0; run < 2000; run += 1) {
      const samples = Array.from({ length: 1 + rand(4) }, () => { const start = rand(2400); const oura = rand(2) === 0;
        return slept(at(start), at(start + 30 + rand(500)), oura ? "oura" : "apple_healthkit", oura ? "Oura" : undefined); });
      const manual = rand(2) ? [typed(180 + rand(360), at(540 + rand(1800)), at(5000))] : [];
      const days = [...Map.groupBy(samples, (s) => localDateOf(s.start_time, TZ)).values()].map((s) => rollUpDay(s, TZ));
      const wake = (s: { end: string }) => addDays(localDateOf(s.end, TZ), -1);
      for (const [evening, n] of filedNights(days, manual, TZ)) {
        const main = days.flatMap((d) => d.sleeps ?? []).concat(manual.map((m) => ({ ...m, kind: "manual" })))
          .filter((s) => s.minutes >= 180 && wake(s) === evening && !(hourOf(s.start) >= 12 && localDateOf(s.start, TZ) === localDateOf(s.end, TZ)));
        for (const minutes of [...main.map((s) => s.minutes), nightMinutes(n)!]) expect(n.shortest).toBeLessThanOrEqual(minutes);
      }
    }
  });
  it("pieces more than three hours apart are never added up, and the longest speaks", () => {
    expect(minutes(slept("2027-03-07T05:30:00Z", "2027-03-07T08:00:00Z"), slept("2027-03-07T11:30:00Z", "2027-03-07T14:00:00Z"))).toEqual({ all: 300, split: 2, by: { "2027-03-06": 150 } });
    expect(rollUpDay([slept(...late)], TZ).sleeps).toEqual([{ minutes: 300, start: late[0], end: late[1], kind: "apple_healthkit" }]);
  });
});
describe("last night", () => {
  const night = (date: string, minutes: number | null, manual: number | null = null) => ({ date, minutes, manual: manual === null ? null : { minutes: manual } });
  it.each([
    ["the evening before, over one that began after midnight", [night("2027-03-08", 400), night("2027-03-07", 300)], 300],
    ["a measured one over a typed one", [night("2027-03-07", 450, 300)], 450],
    ["a typed one when nothing measured it", [night("2027-03-07", null, 330)], 330],
    ["never the night that follows", [night("2027-03-08", 310), night("2027-03-07", null)], null],
    ["nothing older", [night("2027-03-06", null, 460)], null],
  ])("is %s", (_, nights, minutes) => { expect(nightMinutes(lastNight(nights, "2027-03-08") ?? undefined)).toBe(minutes); });
});
