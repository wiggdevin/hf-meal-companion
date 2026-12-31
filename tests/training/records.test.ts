/** What counts as a record of an exercise or of runs, and how the weeks are drawn. Synthetic data only. */
import { describe, expect, it } from "vitest";
import { best, fallen, inUnit, liftHistory, liftMeasures, runHistory, runMeasures, type Day, type LiftedSet, type Run } from "@/lib/training/records";

const set = (load: number | null, reps: number | null, over: Partial<LiftedSet> = {}): LiftedSet => ({ load, unit: load === null ? null : "kg", reps, rpe: null, side: null, bodyweight: false, ...over });
const body = (load: number | null, reps: number | null, over: Partial<LiftedSet> = {}) => set(load, reps, { bodyweight: true, ...over });
const on = <T>(date: string, ...did: T[]): Day<T> => ({ id: date, startedAt: `${date}T17:00:00.000Z`, tz: "America/New_York", did });
const records = (...sets: LiftedSet[]) => liftHistory([on("2027-03-01", ...sets)], 0, "kg").records.map((r) => `${r.meta.split(",")[0]}: ${r.title}`);
const run = (metres: number | null, minutes: number): Run => ({ metres, ms: minutes * 60_000 });

describe("the records of a lift", () => {
  it("holds the heaviest set and the best estimate, which only sets of 1 to 10 reps make", () => {
    expect(records(set(100, 5), set(100, 6), set(110, 1), set(80, 20))).toEqual(["Heaviest set: 110 kg, 1 rep", "Best estimated one-rep max: About 120 kg, from 100 kg, 6 reps"]);
    expect(records(set(60, 12))).toEqual(["Heaviest set: 60 kg, 12 reps"]);
    expect(records(set(100, 1))[1]).toBe("Best estimated one-rep max: About 100 kg, from 100 kg, 1 rep");
    expect(records(set(100, 5), set(100, 8))[0]).toBe("Heaviest set: 100 kg, 8 reps");
  });
  it("keeps bodyweight, added weight and help apart, and a set of one side says so", () => {
    expect(records(body(null, 12), body(0, 14), body(20, 5), body(-30, 25))).toEqual(["Most added weight: Bodyweight + 20 kg, 5 reps", "Most reps at bodyweight: 14 reps"]);
    expect(records(set(24, 8, { side: "left" }))[0]).toBe("Heaviest set: 24 kg, 8 reps, left side");
  });
  it("counts no set without a rep, without its reps or without its weight", () => {
    expect(records(set(140, 0), set(140, null), set(null, 30), set(0, 30), body(null, 0), body(-10, 9))).toEqual([]);
  });
  it("says every weight in the person's unit, and leaves one that has it already as it was written", () => {
    expect([inUnit(set(100, 5), "lb").load, inUnit(set(225, 5, { unit: "lb" }), "kg"), inUnit(set(62.55, 5), "kg").load, inUnit(body(null, 5), "lb").unit])
      .toEqual([220.5, set(102.1, 5), 62.55, null]);
  });
});
describe("a record that falls", () => {
  const lifts = liftMeasures("kg"), old = [on("2026-11-02", set(null, 8)), on("2026-12-07", set(100, 5)), on("2027-01-04", set(90, 5))];
  it("needs an older day with something to compare, and says since when", () => {
    expect(fallen(on("2027-03-01", set(105, 5)), old, lifts)).toBe("105 kg, 5 reps. Your heaviest set since Dec 7, 2026.");
    expect([fallen(on("2027-03-01", set(105, 5)), [], lifts), fallen(on("2027-03-01", body(null, 9)), old, lifts)]).toEqual([null, null]);
  });
  it("is no record at the same weight and reps, nor by a rounding between two units", () => {
    expect(fallen(on("2027-03-01", set(100, 5), body(-10, 30)), old, lifts)).toBeNull();
    const pounds = [on("2027-01-04", inUnit(set(225, 5, { unit: "lb" }), "kg"))];
    expect(fallen(on("2027-03-01", set(102.1, 5)), pounds, lifts)).toBeNull();
    expect(fallen(on("2027-03-01", set(100, 8)), old, lifts)).toBe("About 127 kg, from 100 kg, 8 reps. Your best estimated one-rep max since Dec 7, 2026.");
  });
});
describe("the weeks", () => {
  it("has one point for each week with its best set, and none for a week without", () => {
    const { weeks, about, days } = liftHistory([on("2027-02-01", set(50, 8)), on("2027-02-03", set(55, 8), set(40, 8)), on("2027-02-15", set(60, 8), set(70, null))], 1, "kg");
    expect(weeks).toEqual({ points: [55, null, 60], text: "Heaviest set of each week, Feb 1, 2027 to Feb 15, 2027. Lowest 55, highest 60 kg." });
    expect(about).toBe("3 lifts on Train since Feb 1, 2027, saved to your account. 1 more can't be read and isn't counted.");
    expect(days.map((d) => [d.title, d.meta])[1]).toEqual(["Feb 3, 2027", "55 kg, 8 reps · 40 kg, 8 reps"]); expect(days[0].id).toBe("2027-02-15");
  });
  it("counts in what the last day was done in, and goes back half a year", () => {
    expect(liftHistory([on("2027-02-01", body(null, 8)), on("2027-02-08", body(null, 10)), on("2027-02-09", body(null, 9), body(-20, 15))], 0, "kg").weeks?.points).toEqual([8, 10]);
    expect(liftHistory([on("2026-01-05", set(50, 8)), on("2027-02-01", set(60, 8))], 0, "kg").weeks).toBeNull();
    expect(liftHistory([on("2027-02-01", set(50, 8))], 0, "kg").weeks).toBeNull();
  });
});
describe("the records of runs", () => {
  it("holds the longest, and the fastest pace over a kilometre or more", () => {
    const { records: held, days } = runHistory([on("2027-02-01", run(5000, 25)), on("2027-02-08", run(900, 3)), on("2027-02-15", run(12_000, 66)), on("2027-02-16", run(null, 30))], 0, "km");
    expect(held).toEqual([{ title: "12 km", meta: "Longest run, Feb 15, 2027" }, { title: "5:00 per km, over 5 km", meta: "Fastest average pace, Feb 1, 2027" }]);
    expect(days.map((d) => d.meta)).toEqual(["30 min", "12 km, 1 h 6 min, 5:30 per km", "0.9 km, 3 min", "5 km, 25 min, 5:00 per km"]);
  });
  it("takes no pace that nobody has run, says it by the mile too, and needs a second to beat one", () => {
    const [, pace] = runMeasures("mi"), held = best([on("2027-02-01", run(50_000, 25)), on("2027-02-02", run(5000, 25))], pace)!;
    expect(pace.say(held.did, held.value)).toBe("8:03 per mile, over 3.11 mi");
    const km = runMeasures("km"), before = [on("2027-02-01", run(5000, 25))];
    expect([fallen(on("2027-02-02", run(5000, 24.99)), before, km), fallen(on("2027-02-02", run(5000, 24)), before, km)]).toEqual([null, "4:48 per km, over 5 km. Your fastest average pace since Feb 1, 2027."]);
  });
});
