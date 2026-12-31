// A run plan to one race, week by week. Pure. It follows general coaching rules: start from what the person runs now, add about a tenth a week at
// most, make every fourth week lighter, keep the long run to half of the week or so, run most of it easy, run less in the last weeks, and rest on
// the day before the race.
import { shiftCalendarDay, weekdayIndex } from "@/lib/today/calendar";
import { MIN_RACE_WEEKS, RACE_IDS, type ProgramRace, type RaceDate, type RaceId } from "@/lib/training/active-program";
import type { DistanceUnit } from "@/lib/training/device-prefs";
import { dayText, distanceText, toMetres } from "@/lib/training/figures";
import { MAX_PLAN_WEEKS } from "@/lib/training/moves";
import { daysBetween } from "@/lib/training/plan-slots";
import { deterministicUuid, type ProgramDayDoc, type ProgramDoc } from "@/lib/training/program-builder";
import type { ScheduleCount } from "@/lib/training/schedule";
import type { Trained } from "@/lib/training/trained";
import type { Calendar } from "@/lib/training/week-calendar";
import type { WeekStep } from "@/lib/training/week-plan";

/** `enough`: the shortest long run that a plan has to reach, and `most` the longest it goes to. `taper`: how many weeks before the race get easier. */
type Race = { label: string; name: string; metres: number; enough: number; most: number; taper: 1 | 2 | 3; fewestRuns: ScheduleCount };
export const RACES: Record<RaceId, Race> = {
  "5k": { label: "5 km", name: "5 km race", metres: 5000, enough: 5000, most: 8000, taper: 1, fewestRuns: 2 },
  "10k": { label: "10 km", name: "10 km race", metres: 10_000, enough: 8000, most: 14_000, taper: 1, fewestRuns: 2 },
  half: { label: "Half marathon", name: "Half marathon", metres: 21_097.5, enough: 16_000, most: 19_000, taper: 2, fewestRuns: 2 },
  marathon: { label: "Marathon", name: "Marathon", metres: 42_195, enough: 28_000, most: 32_000, taper: 3, fewestRuns: 3 },
};
/** What a person runs now, in metres: in a week, and at most in one run. */
export type Runner = { race: RaceId; weekly: number; longest: number; runs: ScheduleCount; lifts: 0 | 1 | 2; unit: DistanceUnit };
export type RaceAsk = Runner & { date: string };

/** The part of the week that the long run is at most. */
const LONG_PART: Record<ScheduleCount, number> = { 2: 0.55, 3: 0.45, 4: 0.4 };
const GROWTH = 1.1, LIGHTER = 0.75, TAPER = [0.5, 0.75], RACE_WEEK = 0.3;
type Week = { metres: number; long: number };
/** The weeks up to the race before their runs are rounded. No run is longer than the long one, and the race week has none of those. */
function raceWeeks({ race, weekly, longest, runs }: Runner, weeks: number): Week[] {
  const { most, taper } = RACES[race], part = LONG_PART[runs], top = Math.max(most, Math.min(longest, RACES.marathon.most)), build = weeks - taper;
  let long = Math.min(weekly * part, longest, top), metres = Math.min(weekly, long * runs);
  const steps = build - Math.floor(build / 4) - 1, by = Math.min(GROWTH, Math.max(1, (top / part / metres) ** (1 / Math.max(1, steps))));
  return Array.from({ length: weeks }, (_, i) => {
    const left = weeks - 1 - i;
    if (left < taper) return left === 0 ? { metres: metres * RACE_WEEK, long: 0 } : { metres: metres * TAPER[left - 1], long: long * TAPER[left - 1] };
    if (i % 4 === 3) return { metres: metres * LIGHTER, long: long * LIGHTER };
    if (i > 0) { long = Math.min(metres * by * part, long * GROWTH, top); metres = Math.min(metres * by, long * runs); }
    return { metres, long };
  });
}
const longestOf = (weeks: readonly Week[]) => Math.max(...weeks.map((w) => w.long));
/** Whether the long runs get there in time. */
const getsThere = (who: Runner, weeks: number) => longestOf(raceWeeks(who, weeks)) >= RACES[who.race].enough - 1;

/** Why there is no plan, the first day a race can be on, and a shorter race that works on the day that was asked for. */
export type NoRace = { reason: string; from?: string; instead?: RaceId };
/** The shortest run a plan makes sense with. */
const SHORTEST: Record<DistanceUnit, number> = { km: 2, mi: 1.5 };
const day = (date: string) => dayText(`${date}T12:00:00Z`, "UTC");
/** The first day of the plan and how many weeks it has: whole ones that end on race day. */
export function planRace(ask: RaceAsk, today: string): { start: string; weeks: number } | NoRace {
  const { race, date, weekly, longest, runs, unit } = ask, { name, fewestRuns } = RACES[race], least = toMetres(SHORTEST[unit], unit);
  if (runs < fewestRuns) return { reason: `A ${name.toLowerCase()} needs at least ${fewestRuns} run days a week.` };
  if (weekly < least * runs || longest < least) return { reason: `This plan builds on running you do already. Start it when you run about ${distanceText(least * runs, unit)} a week and ${distanceText(least, unit)} at a time${runs > 2 ? ", or pick fewer run days" : ""}.` };
  const weeks = Math.floor((daysBetween(today, date) + 1) / 7);
  if (weeks > MAX_PLAN_WEEKS) return { reason: `That race is more than ${MAX_PLAN_WEEKS} weeks away. Come back on ${day(shiftCalendarDay(date, 1 - MAX_PLAN_WEEKS * 7))}. Until then, run as you do now.` };
  if (weeks >= MIN_RACE_WEEKS && getsThere(ask, weeks)) return { start: shiftCalendarDay(date, 1 - weeks * 7), weeks };
  const first = Array.from({ length: MAX_PLAN_WEEKS - MIN_RACE_WEEKS + 1 }, (_, n) => MIN_RACE_WEEKS + n).find((n) => n > weeks && getsThere(ask, n));
  const instead = weeks < MIN_RACE_WEEKS ? undefined : RACE_IDS.slice(0, RACE_IDS.indexOf(race)).findLast((id) => getsThere({ ...ask, race: id }, weeks));
  const from = first && shiftCalendarDay(today, first * 7 - 1), soon = weeks < MIN_RACE_WEEKS ? `A race plan needs at least ${MIN_RACE_WEEKS} weeks.`
    : `${day(date)} is too soon for a safe ${name.toLowerCase()} plan from ${distanceText(weekly, unit)} a week and ${distanceText(longest, unit)} at a time.`;
  return { ...(from ? { from } : {}), ...(instead ? { instead } : {}),
    reason: `${soon} ${from ? `The first day that works is ${day(from)}.` : `Even ${MAX_PLAN_WEEKS} weeks are too few. Run a little more each week first.`}` };
}

const LONG = "Long Run", RUN: Record<string, string> = { "Easy Run": "Easy enough to talk", "Steady Run": "A little harder, still under control", [LONG]: "Slow and easy, the longest of the week" };
/** Where the week's workouts stand, in days after the long run. The sixth is the day before the next one: rest. */
const LAYOUT: Record<ScheduleCount, { runs: Record<number, string>; lifts: readonly number[] }> = {
  2: { runs: { 0: LONG, 3: "Easy Run" }, lifts: [5, 1] },
  3: { runs: { 0: LONG, 2: "Easy Run", 4: "Steady Run" }, lifts: [5, 1] },
  4: { runs: { 0: LONG, 2: "Easy Run", 3: "Steady Run", 5: "Easy Run" }, lifts: [4, 1] },
};
/** The dates of the last `weeks` weeks before the race, in whole and half kilometres or miles, never rounded up. No lift in the race week. */
function raceDates(who: RaceAsk, days: readonly ProgramDayDoc[], weeks: number): RaceDate[] {
  const start = shiftCalendarDay(who.date, 1 - weeks * 7), plan = raceWeeks(who, weeks), halves = (m: number) => Math.floor(m / toMetres(0.5, who.unit) + 0.001), short = days.filter((d) => d.kind === "run" && d.name !== LONG);
  return Array.from({ length: weeks * 7 - 2 }, (_, n) => shiftCalendarDay(start, n)).flatMap((date, n) => {
    const at = days.findIndex((d) => d.weekday === weekdayIndex(date)), last = n >= (weeks - 1) * 7, { metres, long } = plan[Math.floor(n / 7)];
    if (at < 0 || (last && (days[at].kind === "lift" || days[at].name === LONG))) return [];
    if (days[at].kind === "lift") return [{ date, day: at }];
    const each = days[at].name === LONG ? halves(long) : last ? halves(metres / Math.max(2, short.length))
      : Math.min(halves(long), Math.floor((halves(metres) - halves(long) + short.indexOf(days[at])) / short.length));
    return [{ date, day: at, metres: toMetres(Math.max(1, each) / 2, who.unit) }];
  });
}
/** The program for a race that `planRace` said yes to. `lifts` holds the two strength days that it can take over. */
export function raceProgram(ask: RaceAsk, { start, weeks }: { start: string; weeks: number }, lifts: ProgramDoc): ProgramDoc {
  const { name, metres } = RACES[ask.race], { runs, lifts: at } = LAYOUT[ask.runs], raceDay = weekdayIndex(ask.date);
  const longDay = raceDay === 5 ? 5 : 6, on = (after: number) => (longDay + Number(after)) % 7, first = weekdayIndex(start); // The weekend, on the day of the race where that is Saturday.
  const strength = lifts.days.filter((d) => d.kind === "lift").slice(0, ask.lifts).map((d, i) => ({ ...d, weekday: on(at[i]), routineId: deterministicUuid(`routine:race:${lifts.equipment}:${lifts.level}:${i}`) }));
  const days = [...Object.entries(runs).map(([after, run]): ProgramDayDoc => ({ name: run, kind: "run", focus: RUN[run], routineId: null, exercises: [], guide: { mode: "distance", metres: null }, minutes: null, weekday: on(Number(after)) })), ...strength]
    .sort((a, b) => ((a.weekday - first + 7) % 7) - ((b.weekday - first + 7) % 7));
  return { ...lifts, id: deterministicUuid(`race:${ask.race}:${ask.date}`), templateId: "race", name, weeks, days, race: { id: ask.race, date: ask.date, metres, dates: raceDates(ask, days, weeks) },
    schedule: { count: Math.min(4, days.length) as ScheduleCount, start, weekdays: days.map((d) => d.weekday).sort((a, b) => a - b) } };
}

const total = (runs: readonly RaceDate[]) => runs.reduce((sum, r) => sum + (r.metres ?? 0), 0), farthest = (runs: readonly RaceDate[]) => Math.max(0, ...runs.map((r) => r.metres ?? 0));
/** The week of the plan that a date is in, from 0. */
const weekOn = ({ schedule }: ProgramDoc, date: string) => Math.floor(daysBetween(schedule.start, date) / 7);
const inWeek = (doc: ProgramDoc, week: number) => doc.race!.dates.filter((d) => weekOn(doc, d.date) === week);
/** What each week of a race plan asks for, in a few words. */
export function raceSteps(doc: ProgramDoc, unit: DistanceUnit): WeekStep[] {
  const weeks = Array.from({ length: doc.weeks }, (_, i) => inWeek(doc, i)), sums = weeks.map(total);
  return weeks.map((runs, i) => {
    const more = sums[i] - (sums[i - 1] ?? 0), said = distanceText(sums[i], unit);
    if (i === doc.weeks - 1) return { week: i + 1, title: "Race week", detail: sums[i] > 0 ? `${said} of short runs, then the race.` : "Rest, then the race." };
    return { week: i + 1, detail: `${said}, the longest run ${distanceText(farthest(runs), unit)}.`,
      title: i === 0 ? "Start where you are" : more > 0 ? "A little more" : more === 0 ? "Same again" : sums.slice(i + 1, -1).some((s) => s > sums[i]) ? "Lighter week" : "Rest up for the race" };
  });
}
/** What the runs of the last four weeks come to, a week and at most. Null where there are none with a distance. */
export function ranLately(trained: readonly Trained[], today: string): Pick<Runner, "weekly" | "longest"> | null {
  const runs = trained.flatMap((s) => (s.kind === "run" && s.distanceM && s.date > shiftCalendarDay(today, -28) ? [{ date: s.date, day: 0, metres: s.distanceM }] : []));
  return runs.length > 0 ? { weekly: total(runs) / 4, longest: farthest(runs) } : null;
}
/** How far along it is. The workouts done are not counted: Train knows the last weeks only, and a race plan can be longer. */
export const raceNow = (doc: ProgramDoc, today: string): string =>
  `${today < doc.schedule.start ? `Starts on ${day(doc.schedule.start)}` : `Week ${weekOn(doc, today) + 1} of ${doc.weeks}`}. Race day is ${day(doc.race!.date)}.`;

/** Near enough to a distance that was asked for: a watch measures a little less than the map. */
const NEAR = 0.9;
type Weeks = Pick<Calendar, "slots" | "trained">;
/** What was not run in a week of the plan: the long run, or more than half of the distance. A run without a distance counts as planned, and one on
 *  another day of the week for as far as it went. */
function missedIn({ slots, trained }: Weeks, { schedule }: ProgramDoc, week: number): "long" | "half" | null {
  const runs = slots.filter((s) => s.week === week + 1 && s.day.kind === "run").map(({ day, done }) => ({ day, done, metres: (day.guide.mode === "distance" && day.guide.metres) || 0 }));
  const [from, to] = [week, week + 1].map((n) => shiftCalendarDay(schedule.start, n * 7)), taken = new Set(slots.map((s) => s.done));
  const others = trained.filter((s) => (s.kind === "run" || s.kind === null) && s.date >= from && s.date < to && !taken.has(s)).map((s) => s.distanceM ?? 0);
  const ran = [...runs.map((r) => (r.done ? r.done.distanceM ?? r.metres : 0)), ...others], sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
  return runs.some((r) => r.day.name === LONG && !r.done && !ran.some((m) => m >= r.metres * NEAR)) ? "long" : sum(ran) * 2 < sum(runs.map((r) => r.metres)) ? "half" : null;
}
/** The plan as it was before `held`, for this week and the ones behind it. */
export const keepRace = (doc: ProgramDoc, held?: ProgramRace["held"]): ProgramDoc => {
  const { held: now, ...race } = doc.race!, from = shiftCalendarDay(doc.schedule.start, (now?.week ?? 0) * 7);
  return { ...doc, race: { ...race, dates: [...race.dates.filter((d) => d.date < from), ...(now?.before ?? [])], ...(held ? { held } : {}) } };
};
/** After a week that was not run, this one stays at the most that was, and the plan builds up again from there. Null: nothing to change. A run that
 *  a watch sends late puts the plan back. In the last weeks before the race nothing is held: they are easy already. */
export function holdRace({ program: doc, today, knownFrom, distanceUnit: unit, ...done }: Weeks & Pick<Calendar, "program" | "today" | "knownFrom" | "distanceUnit">): ProgramDoc | null {
  const race = doc?.race; if (!doc || !race) return null;
  const week = weekOn(doc, today), from = shiftCalendarDay(doc.schedule.start, week * 7), left = doc.weeks - week;
  if (week < 1 || left <= RACES[race.id].taper || knownFrom === null || knownFrom > shiftCalendarDay(from, -7)) return null;
  const why = missedIn(done, doc, week - 1);
  if (race.held?.week === week) return race.held.before && !why ? keepRace(doc) : null;
  if (!why) return null;
  const finished = Array.from({ length: week - 1 }, (_, n) => n).filter((n) => !missedIn(done, doc, n)).map((n) => inWeek(doc, n));
  const level = finished.reduce((most, runs) => (total(runs) > total(most) ? runs : most), finished[0] ?? inWeek(doc, 0)), now = inWeek(doc, week), next = shiftCalendarDay(from, 7);
  const again = raceDates({ race: race.id, date: race.date, weekly: total(level), longest: farthest(level), runs: doc.days.filter((d) => d.kind === "run").length as ScheduleCount, lifts: 0, unit }, doc.days, left);
  // A lighter week stays as it is.
  const dates = [...race.dates.filter((d) => d.date < from), ...(total(now) <= total(level) ? now : again.filter((d) => d.date < next)), ...again.filter((d) => d.date >= next)];
  return JSON.stringify(dates) === JSON.stringify(race.dates) ? null : { ...doc, race: { ...race, dates, held: { week, why, before: race.dates.filter((d) => d.date >= from) } } };
}
/** Why this week was held, while it runs and the person has not chosen otherwise. */
export function heldText(doc: ProgramDoc, today: string, unit: DistanceUnit): { title: string; text: string } | null {
  const { held, id, dates } = doc.race!, week = weekOn(doc, today); if (held?.week !== week || !held.before) return null;
  const most = farthest(dates.filter((d) => d.date >= today)), { enough, name } = RACES[id];
  return { title: held.why === "long" ? "You missed last week's long run" : "You ran less than half of last week's distance",
    text: `This week stays at ${distanceText(total(inWeek(doc, week)), unit)}, and the plan builds up again from there.${most < enough - toMetres(0.5, unit) ? ` Its longest run is now ${distanceText(most, unit)}, less than a ${name.toLowerCase()} asks for. A shorter race may suit you better.` : ""}` };
}
