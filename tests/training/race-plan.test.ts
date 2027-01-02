// The plan to a race: exact weeks, the rules that keep every one of them safe, and an honest no. Synthetic runners only.
import { describe, expect, it } from "vitest";
import { shiftCalendarDay, weekdayIndex } from "@/lib/today/calendar";
import { activeProgramProgress, parseProgramDoc, programDayOn, programOver, RACE_IDS, workoutAfter, workoutOn } from "@/lib/training/active-program";
import { daySentence } from "@/lib/training/day-brief";
import { toMetres } from "@/lib/training/figures";
import { planSlots, type Plans } from "@/lib/training/plan-slots";
import { buildProgramFromTemplate, type ProgramDoc } from "@/lib/training/program-builder";
import { heldText, holdRace, keepRace, planRace, raceNow, raceProgram, RACES, raceSteps, ranLately, type NoRace, type RaceAsk } from "@/lib/training/race-plan";
import type { Trained } from "@/lib/training/trained";
import { dayCard, liftPath, workoutOf, type Calendar } from "@/lib/training/week-calendar";

const MON = "2027-03-08"; // A Monday.
const ASK: RaceAsk = { race: "10k", date: "2027-05-23", weekly: 20_000, longest: 8000, runs: 3, lifts: 1, unit: "km" };
const LIFTS = buildProgramFromTemplate("hybrid-run-lift", { today: MON, days: 4 });
const refused = (over: Partial<RaceAsk>, today = MON) => { const no = planRace({ ...ASK, ...over }, today); if (!("reason" in no)) throw new Error("a plan"); return no as NoRace; };
function plan(over: Partial<RaceAsk> = {}, today = MON): ProgramDoc {
  const ask = { ...ASK, ...over }, yes = planRace(ask, today); if ("reason" in yes) throw new Error(yes.reason);
  return parseProgramDoc(JSON.stringify(raceProgram(ask, yes, LIFTS)))!;
}
const dates = (doc: ProgramDoc) => Array.from({ length: doc.weeks * 7 }, (_, n) => shiftCalendarDay(doc.schedule.start, n));
const far = (doc: ProgramDoc, date: string) => { const day = programDayOn(doc, date); return day?.guide.mode === "distance" ? day.guide.metres! : 0; };
const asked = (doc: ProgramDoc, week: number) => dates(doc).slice(week * 7 - 7, week * 7).map((d) => { const day = programDayOn(doc, d); return day && (day.kind === "run" ? `${day.name} ${far(doc, d) / 1000}` : day.name); });
const weekly = (doc: ProgramDoc) => Array.from({ length: doc.weeks }, (_, w) => dates(doc).slice(w * 7, w * 7 + 7).filter((d) => d !== doc.race!.date).map((d) => far(doc, d)));
const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);

describe("the weeks up to a race", () => {
  it("builds up to a 10 km race with a distance for each run, and ends on race day", () => {
    const doc = plan(); expect([doc.name, doc.weeks, doc.schedule]).toEqual(["10 km race", 11, { count: 4, start: MON, weekdays: [1, 3, 4, 6] }]);
    expect(asked(doc, 1)).toEqual([null, "Easy Run 6", null, "Steady Run 6", "Strength A", null, "Long Run 8"]);
    expect(asked(doc, 10)).toEqual([null, "Easy Run 8.5", null, "Steady Run 8.5", "Strength A", null, "Long Run 14"]);
    expect(asked(doc, 11)).toEqual([null, "Easy Run 4.5", null, "Steady Run 4.5", null, null, "Race day 10"]);
    expect([programOver(doc, "2027-05-23"), programOver(doc, "2027-05-24")]).toEqual([false, true]);
    expect(raceSteps(doc, "km").map((s) => `${s.title}: ${s.detail}`)).toEqual([
      "Start where you are: 20 km, the longest run 8 km.", "A little more: 21 km, the longest run 8.5 km.", "A little more: 22.5 km, the longest run 9.5 km.", "Lighter week: 17 km, the longest run 7 km.",
      "A little more: 24 km, the longest run 10.5 km.", "A little more: 25.5 km, the longest run 11.5 km.", "A little more: 27 km, the longest run 12 km.", "Lighter week: 20.5 km, the longest run 9 km.",
      "A little more: 29 km, the longest run 13 km.", "A little more: 31 km, the longest run 14 km.", "Race week: 9 km of short runs, then the race."]);
  });
  it("takes three weeks to rest before a marathon, two before a half and one before the short ones", () => {
    const marathon = plan({ race: "marathon", date: "2027-07-11", weekly: 40_000, longest: 16_000, runs: 4, lifts: 2 });
    expect(weekly(marathon).map((w) => sum(w) / 1000)).toEqual([40, 42.5, 45, 34, 48, 51, 54.5, 41, 58, 62, 66, 49.5, 70.5, 75, 80, 60, 40, 24]);
    expect(raceSteps(marathon, "km").slice(-4).map((s) => s.title)).toEqual(["A little more", "Rest up for the race", "Rest up for the race", "Race week"]);
    expect(asked(marathon, 15)).toEqual(["Strength B", "Easy Run 16", "Steady Run 16", "Strength A", "Easy Run 16", null, "Long Run 32"]);
    const titles = (doc: ProgramDoc) => raceSteps(doc, "km").slice(-3).map((s) => s.title);
    expect(titles(plan({ race: "half", date: "2027-06-20" }))).toEqual(["A little more", "Rest up for the race", "Race week"]); expect(titles(plan())).toEqual(["A little more", "A little more", "Race week"]);
  });
  it("counts in halves of the person's own unit, and takes the long run to a Saturday race", () => {
    const doc = plan({ race: "half", unit: "mi", weekly: toMetres(12, "mi"), longest: toMetres(6, "mi"), date: "2027-06-12" });
    expect(raceSteps(doc, "mi").slice(0, 2).map((s) => s.detail)).toEqual(["12 mi, the longest run 5 mi.", "13 mi, the longest run 5.5 mi."]);
    expect(weekly(doc).flat().every((m) => Math.abs((m / 804.672) - Math.round(m / 804.672)) < 0.001)).toBe(true);
    expect([doc.schedule.start, doc.days.find((d) => d.name === "Long Run")!.weekday]).toEqual(["2027-03-14", 5]);
  });
  it("keeps the rules for every runner it says yes to", () => {
    let seen = 0;
    for (const race of RACE_IDS) for (const runs of [2, 3, 4] as const) for (const lifts of [0, 2] as const) for (const unit of ["km", "mi"] as const)
      for (const [week, one] of [[8, 3], [20, 18], [30, 6], [45, 21], [90, 35]]) for (const n of [40, 58, 79, 111, 182]) {
        const ask: RaceAsk = { race, runs, lifts, unit, weekly: week * 1000, longest: one * 1000, date: shiftCalendarDay(MON, n) }, yes = planRace(ask, MON); if ("reason" in yes) continue;
        seen += 1; const doc = plan(ask), weeks = weekly(doc), why = JSON.stringify(ask), half = toMetres(0.5, unit) + 1, { taper, enough } = RACES[race], build = weeks.length - taper;
        expect([doc.schedule.start >= MON, doc.schedule.start < shiftCalendarDay(MON, 7), dates(doc).at(-1), programDayOn(doc, ask.date)?.name], why).toEqual([true, true, ask.date, "Race day"]);
        const part = { 2: 0.55, 3: 0.45, 4: 0.4 }[runs];
        weeks.forEach((w, i) => {
          const grown = 1.1 ** (i - Math.floor(i / 4)); // A tenth for each week that was not a lighter one.
          expect(i >= build || (sum(w) <= ask.weekly * grown + 1 && Math.max(...w) <= ask.longest * grown + 1), `${why} week ${i + 1} grows too fast`).toBe(true);
          expect(i >= build || Math.max(...w) <= sum(w) * part + half, `${why} week ${i + 1} has too long a run`).toBe(true);
          if (i < build && i % 4 === 3) expect(sum(w), `${why} week ${i + 1} is not lighter`).toBeLessThan(sum(weeks[i - 1]));
          if (i >= build) expect(sum(w), `${why} week ${i + 1} does not rest`).toBeLessThan(Math.max(...weeks.slice(0, build).map(sum)) * 0.8);
        });
        expect(Math.max(...weeks.slice(0, build).flat()), `${why} never gets there`).toBeGreaterThan(enough - half);
        for (const d of dates(doc)) {
          const [now, next] = [d, shiftCalendarDay(d, 1)].map((x) => programDayOn(doc, x));
          if (next && ["Long Run", "Race day"].includes(next.name)) expect(now, `${why} ${d}`).toBeNull();
          if (now?.kind === "lift") expect(d < shiftCalendarDay(ask.date, -6), `${why} lifts on ${d}`).toBe(true);
        }
        expect(doc.days.filter((d) => d.kind === "lift")).toHaveLength(lifts); expect(doc.days.filter((d) => d.kind === "run")).toHaveLength(runs);
      }
    expect(seen).toBeGreaterThan(200);
  });
  it("puts the long run on Sunday when the race is on a weekday", () => {
    const doc = plan({ date: "2027-05-26" }); // A Wednesday.
    expect([doc.schedule.start, weekdayIndex(doc.race!.date), doc.days.find((d) => d.name === "Long Run")!.weekday]).toEqual(["2027-03-11", 2, 6]);
    expect(dates(doc).slice(-7).map((d) => programDayOn(doc, d)?.name ?? null)).toEqual(["Steady Run", null, null, null, null, null, "Race day"]);
  });
});

describe("an honest no", () => {
  it("names the first day that works, and a shorter race for the day that was asked", () => {
    expect(refused({ race: "marathon", date: "2027-05-02", weekly: 40_000, longest: 16_000, runs: 4 })).toEqual({ from: "2027-05-30", instead: "half",
      reason: "Sun, May 2 is too soon for a safe marathon plan from 40 km a week and 16 km at a time. The first day that works is Sun, May 30." });
    expect(plan({ race: "marathon", date: "2027-05-30", weekly: 40_000, longest: 16_000, runs: 4 }).weeks).toBe(12); expect(plan({ race: "half", date: "2027-05-02", weekly: 40_000, longest: 16_000, runs: 4 }).weeks).toBe(8);
    expect(refused({ date: "2027-03-28" })).toEqual({ from: "2027-04-11", reason: "A race plan needs at least 5 weeks. The first day that works is Sun, Apr 11." });
  });
  it("says when the running is not there yet, the race is too far off or the days are too few", () => {
    expect(refused({ race: "marathon", weekly: 8000, longest: 4000, runs: 4, date: "2027-08-29" })).toMatchObject({ instead: "half", reason: expect.stringMatching(/Even 26 weeks are too few\. Run a little more each week first\.$/) });
    expect(refused({ weekly: 0, longest: 0 }).reason).toBe("This plan builds on running you do already. Start it when you run about 6 km a week and 2 km at a time, or pick fewer run days.");
    expect(refused({ date: "2027-12-01" }).reason).toBe("That race is more than 26 weeks away. Come back on Thu, Jun 3. Until then, run as you do now."); expect(plan({ date: "2027-12-01" }, "2027-06-03").weeks).toBe(26);
    expect(refused({ race: "marathon", runs: 2 }).reason).toBe("A marathon needs at least 3 run days a week.");
  });
});

const run = (date: string, name: string | null, km: number | null): Trained => ({ id: date, kind: "run", name, date, minutes: 40, startedAt: `${date}T09:00:00Z`, endedAt: `${date}T09:40:00Z`, distanceM: km && km * 1000, lifts: null });
const calendar = (program: ProgramDoc, today: string, trained: Trained[] = [], knownFrom: string | null = "2027-01-01"): Calendar =>
  ({ today, program, slots: planSlots(program, trained), schedule: null, endurance: [], runs: [], trained, knownFrom, distanceUnit: "km" } satisfies Plans & { distanceUnit: "km" });
/** Every run of the first `weeks` weeks as it was asked, except those left out. */
const ranAll = (doc: ProgramDoc, weeks: number, without: string[] = []) => dates(doc).slice(0, weeks * 7).filter((d) => far(doc, d) > 0 && !without.includes(d)).map((d) => run(d, null, far(doc, d) / 1000));

describe("a race plan as the program", () => {
  it("is read by a phone that knows it, while the programs of four weeks stay as they were", () => {
    const doc = plan(), text = (over: object) => JSON.stringify({ ...doc, ...over }); expect(doc.race!.dates).toHaveLength(42); expect(JSON.stringify(plan({ race: "marathon", weekly: 50_000, longest: 20_000, runs: 4, lifts: 2, date: "2027-09-05" })).length).toBeLessThan(10_000);
    // Four weeks and no race is all that an older release takes, so it can never show these days as a week that repeats.
    expect(doc.weeks).not.toBe(4); expect([text({ weeks: 4 }), text({ race: undefined }), text({ weeks: 27 }), text({ weeks: 11.5 })].map(parseProgramDoc)).toEqual([null, null, null, null]);
    for (const bad of [{ id: "ultra" }, { date: 5 }, { metres: 0 }, { dates: [{ date: MON, day: 9 }] }, { dates: [{ date: "2027-03-09", day: 0 }] }, { dates: "none" }, { held: { week: "1" } }]) expect(parseProgramDoc(text({ race: { ...doc.race, ...bad } })), JSON.stringify(bad)).toBeNull();
    expect(parseProgramDoc(JSON.stringify(LIFTS))).toEqual(LIFTS); expect(parseProgramDoc(JSON.stringify({ ...LIFTS, weeks: 5 }))).toBeNull();
  });
  it("says each date on the calendar and never a time or a pace", () => {
    const doc = plan(), c = calendar(doc, MON); expect(dayCard(c, "2027-03-14")).toMatchObject({ title: "Long Run", kind: "run", minutes: null, line: "8 km. Slow and easy, the longest of the week" });
    expect(dayCard({ ...c, distanceUnit: "mi" }, "2027-05-23")).toMatchObject({ title: "Race day", line: "6.21 mi. Start slower than feels right" }); expect(dayCard(c, "2027-03-12").line).toBe("3 × 6–10. Full body lift");
    expect([workoutOn(doc, null, "2027-03-09")?.name, workoutOn(doc, null, MON), workoutAfter(doc, "2027-03-01")?.date]).toEqual(["Easy Run", null, "2027-03-09"]);
    expect(activeProgramProgress(doc, "2027-05-21")).toMatchObject({ week: 11, todayDay: { name: "Race day" } });
    expect([raceNow(doc, "2027-03-05"), raceNow(doc, "2027-05-23")]).toEqual(["Starts on Mon, Mar 8. Race day is Sun, May 23.", "Week 11 of 11. Race day is Sun, May 23."]);
    const path = liftPath({ ...c, trained: [{ ...run("2027-03-01", null, null), kind: "lift", lifts: [{ exercise: "Goblet squat", sets: [{ load: 30, unit: "lb", reps: 8, rpe: null, side: null, bodyweight: false }] }] } as unknown as Trained] }, "Strength A", "Goblet squat");
    expect(new Set(path.map((x) => `${x.load} ${x.plan}`)), "the lifts stay as they are").toEqual(new Set(["null 6–10"]));
  });
  it("is on the calendar without going through all of its dates for each of them", () => {
    const doc = plan({ race: "marathon", weekly: 50_000, longest: 20_000, runs: 4, lifts: 2, date: "2027-09-05" }), { dates: all } = doc.race!; let reads = 0;
    const slots = planSlots({ ...doc, race: { ...doc.race!, get dates() { reads += 1; return all; } } }, []); expect(slots).toHaveLength(all.length + 1); expect(reads).toBeLessThan(doc.weeks * 7 * 5);
  });
  it("leaves room for a long run before a meal", () => {
    const at = (km: number) => { const doc = plan(), date = "2027-03-14"; doc.race!.dates.find((d) => d.date === date)!.metres = km * 1000;
      return daySentence({ workout: workoutOf(calendar(doc, date), date), meal: { name: "Lunch", time: "13:00" } as never, meals: "ahead" as never, minutes: 10 * 60 }); };
    expect(at(16)).toBe("There's time for Long Run before Lunch at 1:00 pm."); expect(at(24)).toBe("Eat first: Lunch at 1:00 pm. Then Long Run.");
  });
  it("takes what was run lately from the last four weeks", () => {
    expect(ranLately([run("2027-02-07", null, 30), run("2027-02-10", null, 10), run("2027-03-01", null, 14), run("2027-03-02", null, null)], MON)).toEqual({ weekly: 6000, longest: 14_000 }); expect(ranLately([], MON)).toBeNull();
  });
});

describe("after a week that was not run", () => {
  const LONG3 = "2027-03-28", WEEK4 = "2027-03-29", WEEK6 = "2027-04-12", LONG5 = "2027-04-11", km = (doc: ProgramDoc) => weekly(doc).map((w) => sum(w) / 1000);
  it("stays at the most that was finished, builds up again by a tenth, and says why", () => {
    const doc = plan(), held = holdRace(calendar(doc, WEEK6, ranAll(doc, 5, [LONG5])))!;
    // The long run of week 5 is missing. Week 3, with 22.5 km, is the most that was finished.
    expect(km(held)).toEqual([20, 21, 22.5, 17, 24, 22.5, 24.5, 27, 20, 29.5, 8]); expect(asked(held, 11).at(-1)).toBe("Race day 10");
    expect(heldText(held, WEEK6, "km")).toEqual({ title: "You missed last week's long run", text: "This week stays at 22.5 km, and the plan builds up again from there." });
    expect(parseProgramDoc(JSON.stringify(held))).toEqual(held); expect(holdRace(calendar(held, WEEK6, ranAll(doc, 5, [LONG5]))), "once").toBeNull(); expect(heldText(held, "2027-04-19", "km")).toBeNull();
    const kept = keepRace(held, { week: 5 }); expect(kept.race!.dates).toEqual(doc.race!.dates); expect([holdRace(calendar(kept, WEEK6, ranAll(doc, 5, [LONG5]))), heldText(kept, WEEK6, "km")]).toEqual([null, null]);
    expect(holdRace(calendar(held, WEEK6, ranAll(doc, 5))), "the watch sent it late").toEqual(doc);
  });
  it("counts less than half of the distance, leaves a lighter week alone and says when the race asks for more", () => {
    const doc = plan(), short = [...ranAll(doc, 2), run("2027-03-23", null, 2), run("2027-03-25", null, 2), run(LONG3, null, 5)], held = holdRace(calendar(doc, WEEK4, short))!;
    expect(km(held)).toEqual([20, 21, 22.5, 17, 22.5, 24.5, 18, 26.5, 28.5, 31, 9]); expect(heldText(held, WEEK4, "km")!.title).toBe("You ran less than half of last week's distance");
    const from = refused({ race: "half" }).from!, last = plan({ race: "half", date: from }), end = shiftCalendarDay(last.schedule.start, 35), late = holdRace(calendar(last, end, ranAll(last, 4)))!;
    expect(heldText(late, end, "km")!.text).toMatch(/Its longest run is now 13\.5 km, less than a half marathon asks for\. A shorter race may suit you better\.$/);
  });
  it("counts a run on another day of the week for as far as it went", () => {
    const doc = plan(), sat = "2027-04-10", rest = ranAll(doc, 5, [LONG5]), logged = (km: number): Trained => ({ ...run(sat, null, km), kind: null, logged: "From Apple Health" });
    expect(far(doc, LONG5)).toBe(10_500); expect(holdRace(calendar(doc, WEEK6, [...rest, logged(9.8)])), "the long run, a day early and by the watch").toBeNull();
    expect(heldText(holdRace(calendar(doc, WEEK6, [...rest, logged(6)]))!, WEEK6, "km")!.title).toBe("You missed last week's long run");
    const other = [...ranAll(doc, 4), run("2027-04-05", null, 7), run("2027-04-07", null, 6), run(LONG5, null, 5)]; expect(holdRace(calendar(doc, WEEK6, other)), "two of the three on another day").toBeNull();
  });
  it("does nothing while it does not know, in the first week, or once the plan rests for the race", () => {
    const doc = plan(), none = (today: string, from: string | null = "2027-01-01") => holdRace(calendar(doc, today, [], from));
    expect([none("2027-03-10"), none(WEEK6, null), none(WEEK6, "2027-04-06"), none("2027-05-18"), holdRace(calendar(doc, WEEK6, ranAll(doc, 5)))]).toEqual([null, null, null, null, null]);
    expect(holdRace(calendar(LIFTS, MON))).toBeNull(); expect(holdRace(calendar(doc, "2027-03-15", [run("2027-03-14", null, null), run("2027-03-11", null, null)])), "a run without a distance counts").toBeNull();
  });
});
