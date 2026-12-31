/** The figures of the Recap, by hand: every number below is worked out from the made-up days beside it. */
import { describe, expect, it } from "vitest";
import { MAX_DAILY_WINDOW_DAYS } from "@/lib/health/contract";
import { targetEligibility } from "@/lib/profile/rate-eligibility";
import { defaultStore } from "@/lib/store";
import { ENOUGH_DAYS, hidesFigures, periodName, recapPeriods, recapView, type RecapRead, type RecapSpan } from "@/lib/trends/recap";
import { isoShift, windowDates } from "@/lib/trends/series";
import type { Store, StoredDay } from "@/lib/types";
import { healthRow, measuredEntry } from "./fixtures";

const TODAY = "2026-10-21"; // A Wednesday: last week is October 12 to 18, the one before October 5 to 11.
const [WEEK, BEFORE] = [windowDates("2026-10-18", 7), windowDates("2026-10-11", 7)];
const revision = (rev: number, effectiveFrom: string, kcal: number, protein: number) => ({ id: `r${rev}`, revision: rev, rev, effectiveFrom,
  training: { kcal, protein, carbs: 200, fat: 70 }, rest: { kcal, protein, carbs: 200, fat: 70 }, pins: { trainingKcal: null, restKcal: null, proteinG: null } });
const [OLD, NEW] = [revision(1, "2026-08-01", 2000, 120), revision(2, "2026-10-15", 2400, 150)];
type Eaten = Record<string, [kcal: number, protein: number] | "unknown">;
const store = (eaten: Eaten = {}, settings: Partial<Store["settings"]> = {}): Store => {
  const s = defaultStore();
  s.days = Object.fromEntries(Object.entries(eaten).map(([date, of]): [string, StoredDay] => [date, { date,
    extras: [of === "unknown" ? measuredEntry(date, 900, 20, { nutritionPartial: true }) : measuredEntry(date, ...of)] }]));
  s.settings = { ...s.settings, weightUnit: "kg", activeTargetProfile: NEW as never, targetHistory: [OLD, NEW] as never, targetHistorySince: OLD.effectiveFrom, ...settings };
  return s;
};
const each = <T>(dates: string[], values: readonly (T | null)[]) => dates.flatMap((d, i): [string, T][] => (values[i] == null ? [] : [[d, values[i] as T]]));
const read = (over: Partial<RecapRead> = {}): RecapRead =>
  ({ hide: false, health: { status: "ok", rows: [] }, nights: { status: "ok", minutes: new Map() }, workouts: { status: "ok", workouts: [] }, distance: "km", ...over });
const view = (s: Store, r: RecapRead = read(), span: RecapSpan = "week", back = 0) =>
  recapView({ store: s, today: TODAY, periods: recapPeriods(span, TODAY, back), read: r });
const lineOf = (v: ReturnType<typeof view>, label: string) => v.lines.find((l) => l.label === label);
const steps = (pairs: [string, number][]): RecapRead["health"] => ({ status: "ok", rows: pairs.map(([date, n]) => healthRow(date, { steps: n })) });
const weights = (pairs: [string, number][]): RecapRead["health"] =>
  ({ status: "ok", rows: pairs.map(([date, kg]) => healthRow(date, { body_mass_kg: kg, provenance: { body_mass: { kind: "apple_healthkit", end: "" } } })) });

describe("the periods", () => {
  const of = (span: RecapSpan, today: string, back = 0) => { const p = recapPeriods(span, today, back); return [p.now, p.before].map(({ from, to }) => `${from}..${to}`); };
  it("are the last week and month that are over on the person's own date, and the ones before", () => {
    expect(of("week", TODAY)).toEqual(["2026-10-12..2026-10-18", "2026-10-05..2026-10-11"]);
    expect(of("week", "2026-10-18")).toEqual(["2026-10-05..2026-10-11", "2026-09-28..2026-10-04"]); // Sunday is not over.
    expect(of("week", "2026-10-19")).toEqual(["2026-10-12..2026-10-18", "2026-10-05..2026-10-11"]);
    expect(of("week", TODAY, 2)[0]).toBe("2026-09-28..2026-10-04");
    expect(of("month", "2027-01-01")).toEqual(["2026-12-01..2026-12-31", "2026-11-01..2026-11-30"]);
    expect(of("month", "2028-03-31")).toEqual(["2028-02-01..2028-02-29", "2028-01-01..2028-01-31"]);
    expect(of("month", TODAY, 10)).toEqual(["2025-11-01..2025-11-30", "2025-10-01..2025-10-31"]);
  });
  it("are named with a year where it is not this one", () => {
    const name = (span: RecapSpan, today: string, back: number) => periodName(recapPeriods(span, today, back), today);
    expect([name("week", TODAY, 0), name("week", "2027-01-06", 0), name("week", "2027-01-06", 1), name("month", TODAY, 0)])
      .toEqual(["Oct 12 to Oct 18", "Dec 28 to Jan 3", "Dec 21 to Dec 27, 2026", "September 2026"]);
  });
  it("always fit one read of the daily figures", () => {
    for (let i = 0; i < 48; i += 1) for (const span of ["week", "month"] as const) {
      const { read: { from, to }, before } = recapPeriods(span, "2028-06-15", i);
      expect(windowDates(to, MAX_DAILY_WINDOW_DAYS)[0] <= from && isoShift(from, 14) === before.from).toBe(true);
    }
  });
});

describe("food", () => {
  it("adds up a week against the target of each date, beside the week before", () => {
    const now: Eaten = Object.fromEntries(each<[number, number]>(WEEK, [[1900, 100], [2100, 120], [2500, 130], [2400, 150], [2300, 140], null, null]));
    const then: Eaten = Object.fromEntries(each<[number, number]>(BEFORE, [[2000, 120], [2000, 130], [2700, 110], [2100, 120], null, null, null]));
    expect(view(store({ ...now, ...then })).lines).toEqual([
      { label: "Days logged", value: "5 of 7", change: "The week before: 4 of 7." },
      // 2,000 on three days, then 2,400 from October 15: within 10% on all but the third.
      { label: "Days on target", value: "4 of 5", note: "Within 10% of that day's calorie target.", change: "The week before: 3 of 4." },
      { label: "Calories", value: "2,240 kcal a day", note: "Target 2,160 kcal. From 5 days.", change: "40 kcal more than the week before." },
      { label: "Protein", value: "128 g a day", note: "Target 132 g. From 5 days.", change: "8 g more than the week before." },
    ]);
  });
  it("leaves a day with an unknown amount out of the averages, and counts it as logged", () => {
    const v = view(store({ [WEEK[0]]: [2000, 100], [WEEK[1]]: "unknown", [WEEK[2]]: [2200, 110] }));
    expect(v.lines.map((l) => [l.label, l.value, l.note])).toEqual([["Days logged", "3 of 7", undefined],
      ["Days on target", "2 of 2", "Within 10% of that day's calorie target."], ["Calories", "2,100 kcal a day", "Target 2,000 kcal. From 2 days."],
      ["Protein", "105 g a day", "Target 120 g. From 2 days."]]);
    expect(view(store({ [WEEK[1]]: "unknown" })).lines).toEqual([{ label: "Days logged", value: "1 of 7" }]);
  });
  it("names no target where one of the days had none", () => {
    const v = view(store({ [WEEK[2]]: [2300, 100], [WEEK[3]]: [2500, 100] }, { targetHistory: [NEW] as never, targetHistorySince: NEW.effectiveFrom }));
    expect([lineOf(v, "Days on target")?.value, lineOf(v, "Calories")]).toEqual(["1 of 1", { label: "Calories", value: "2,400 kcal a day", note: "From 2 days." }]);
  });
  it("shows a change only when both sides have enough days", () => {
    const days = (dates: string[], n: number): Eaten => Object.fromEntries(dates.slice(0, n).map((d) => [d, [2000, 100]]));
    const changes = (a: number, b: number) => view(store({ ...days(WEEK, a), ...days(BEFORE, b) })).lines.filter((l) => l.change).length;
    expect([ENOUGH_DAYS, changes(4, 4), changes(4, 3), changes(3, 4)]).toEqual([{ week: 4, month: 14 }, 4, 0, 0]);
    expect(lineOf(view(store({ ...days(WEEK, 4), ...days(BEFORE, 5) })), "Calories")?.change).toBe("The same as the week before.");
    const [september, august] = [windowDates("2026-09-30", 30), windowDates("2026-08-31", 31)];
    const month = (b: number) => view(store({ ...days(september, 14), ...days(august, b) }), read(), "month").lines[0];
    expect([month(14), month(13)]).toEqual([{ label: "Days logged", value: "14 of 30", change: "The month before: 14 of 31." }, { label: "Days logged", value: "14 of 30" }]);
  });
});

describe("training, sleep and steps", () => {
  it("counts workouts with their time and distance", () => {
    const workouts = [{ date: "2026-10-11", name: "Walk", minutes: 40 }, { date: "2026-10-12", name: "Lift", minutes: 50 },
      { date: "2026-10-18", name: "Run", minutes: 45, metres: 8200 }, { date: "2026-10-18", name: "Ride", minutes: 60, metres: 20_050 }, { date: "2026-10-19", name: "Run", minutes: 30, metres: 5000 }];
    expect(lineOf(view(store(), read({ workouts: { status: "ok", workouts } })), "Workouts"))
      .toEqual({ label: "Workouts", value: "3", note: "2 h 35 min, 28.25 km.", change: "The week before: 1, 40 min." });
    expect(lineOf(view(store(), read({ workouts: { status: "ok", workouts: workouts.slice(1) } })), "Workouts")?.change).toBeUndefined();
  });
  it("averages the nights that ended in the week, and says how many", () => {
    // Filed by evening: October 11 ended on Monday the 12th, October 18 ended after the week.
    const nights = new Map([...each([isoShift(BEFORE[0], -1), ...BEFORE.slice(0, 6)], [400, 400, 400, 400]), ...each([BEFORE[6], ...WEEK], [420, 480, 450, 435, null, null, null, 60])]);
    expect(lineOf(view(store(), read({ nights: { status: "ok", minutes: nights } })), "Sleep"))
      .toEqual({ label: "Sleep", value: "7h 26m a night", note: "From 4 nights.", change: "46 min more than the week before." });
  });
  it("averages the days that have steps", () => {
    const health = steps([...each(BEFORE, [9000, 9000, 9000, 9000]), ...each(WEEK, [8000, null, 7000, 9001, 4000])]);
    expect(lineOf(view(store(), read({ health })), "Steps")).toEqual({ label: "Steps", value: "7,000 a day", note: "From 4 days.", change: "2,000 less than the week before." });
  });
});

describe("weight", () => {
  /** 0.1 kg down a day, on every second day. */
  const falling = windowDates("2026-10-18", 34).filter((_, i) => i % 2 === 1).map((d, i): [string, number] => [d, 80 - 0.2 * i]);
  it("is the change of the trend line, which one odd weigh-in on the last day does not move", () => {
    const line = { label: "Weight trend", value: "Down 0.7 kg", note: "The line through 11 weigh-ins.", change: "The week before: down 0.7 kg." };
    expect(lineOf(view(store(), read({ health: weights(falling) })), "Weight trend")).toEqual(line);
    const odd = falling.map(([d, kg]): [string, number] => [d, d === "2026-10-18" ? kg + 2 : kg]);
    expect(lineOf(view(store(), read({ health: weights(odd) })), "Weight trend")?.value).toBe("Down 0.7 kg");
    expect(lineOf(view(store({}, { weightUnit: "lb" }), read({ health: weights(falling) })), "Weight trend")?.value).toBe("Down 1.5 lb");
  });
  it("is steady, not known, or left out", () => {
    const flat = falling.map(([d]): [string, number] => [d, 80]);
    expect(lineOf(view(store(), read({ health: weights(flat) })), "Weight trend")?.value).toBe("Steady");
    const two = view(store(), read({ health: weights([["2026-10-12", 81], ["2026-10-18", 80]]) }));
    expect(lineOf(two, "Weight trend")).toEqual({ label: "Weight trend", value: "Not known", note: "It needs about three weigh-ins a week." });
    // Enough for the last two weeks only: there is no trend yet to count the change from.
    expect(lineOf(view(store(), read({ health: weights(falling.slice(-7)) })), "Weight trend")?.value).toBe("Not known");
    expect(view(store()).none).toContain("weigh-ins");
  });
  it("uses the weigh-ins on this phone where health data is off", () => {
    const s = store(); for (const [date, kg] of falling) s.days[date] = { date, weightLb: kg * 2.2046226218 };
    const v = view(s, read({ health: { status: "off" } }));
    expect([lineOf(v, "Weight trend")?.value, v.none, v.unread]).toEqual(["Down 0.7 kg", ["food", "workouts", "sleep"], []]);
  });
});

describe("what is not there", () => {
  const eaten: Eaten = { [WEEK[0]]: [2000, 100] };
  it("is named once, and nothing is said about what could not be read or is off", () => {
    expect(view(store())).toEqual({ lines: [], none: ["food", "workouts", "sleep", "steps", "weigh-ins"], unread: [] });
    const lost = { status: "unavailable" } as const, off = { status: "off" } as const;
    expect(view(store(), read({ health: lost, nights: lost, workouts: lost }))).toEqual({ lines: [], none: ["food"], unread: ["workouts", "sleep", "steps", "weight"] });
    expect(view(store(), read({ health: off, nights: off, workouts: off }))).toEqual({ lines: [], none: ["food", "weigh-ins"], unread: [] });
  });
  it("hides calories and weight where the profile says so, and until the profile could be read", () => {
    const health = weights([["2026-10-12", 81]]), labels = (hide: boolean | null) => { const v = view(store(eaten), read({ hide, health })); return [v.lines.map((l) => l.label), v.none, v.unread]; };
    expect(labels(false)[0]).toEqual(["Days logged", "Days on target", "Calories", "Protein", "Weight trend"]);
    expect(labels(true)).toEqual([["Days logged", "Protein"], ["workouts", "sleep", "steps"], []]);
    expect(labels(null)).toEqual([["Days logged", "Protein"], ["workouts", "sleep", "steps"], ["calories", "weight"]]);
    expect(view(store(), read({ hide: true, health: { status: "unavailable" } })).unread).toEqual(["steps"]);
  });
  it("hides them for these answers only", () => {
    const hidden = (conditions: string[], profileId?: string) => hidesFigures(targetEligibility({ conditions, profiles: profileId ? [{ profileId }] : [] }));
    expect([hidden(["Pregnant"]), hidden(["Breastfeeding"]), hidden(["bulimia"]), hidden([], "eating_disorder_recovery"), hidden([], "minor_under_18")]).toEqual([true, true, true, true, true]);
    expect([hidden([]), hidden(["Diet set by my clinician"]), hidden([], "ckd")]).toEqual([false, false, false]);
  });
});
