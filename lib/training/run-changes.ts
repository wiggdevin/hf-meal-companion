// What changes in a four-week plan of runs or rides: easier runs, the pace, a new plan, or none. Pure, so the server and the phone come to the same answer.
import { shiftCalendarDay } from "@/lib/today/calendar";
import { enduranceName, makeEndurancePlan, type Sport } from "@/lib/training/endurance-plan";
import { clockText } from "@/lib/training/figures";

/** The plan as one sees it from outside. `workout` is the plain name: "Long run". */
export type RunsView = { start: string; pace: number | null; days: readonly { date: string; workout: string; easier?: boolean }[] };
/** `pace`: seconds per km, null for none. `easier` and `planned`: the days whose run gets easier, or goes back to what was planned.
 *  With `start` it is a new plan, and all the rest is about that one. */
export type RunsAsk = { sport: Sport; start?: string; pace?: number | null; easier?: readonly string[]; planned?: readonly string[]; stop?: true };
export type NamedRun = { date: string; workout: string };
/** `pace`: what the plan has after it. */
export type RunsChange = { pace: number | null; easier: NamedRun[]; planned: NamedRun[] };

/** The last day that the coach can see. A new plan starts no later. */
export const SEEN_AHEAD = 55;
const [FASTEST, SLOWEST] = [120, 1200];
export const planWord = (sport: Sport) => (sport === "run" ? "running plan" : "cycling plan");
export const paceWords = (pace: number) => `${clockText(pace)} per km`;
const day = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

/** All of it, or none. It writes nothing. */
export function checkRuns(now: RunsView | null, { sport, start, pace, easier = [], planned = [], stop }: RunsAsk, today: string): RunsChange | { reason: string } {
  const no = (reason: string) => ({ reason }), word = planWord(sport);
  if (stop) {
    if (start !== undefined || pace !== undefined || easier.length || planned.length) return no(`Do you want to stop your ${word}, or to change it?`);
    return now ? { pace: null, easier: [], planned: [] } : no(`You have no ${word}, so there is nothing to stop.`);
  }
  if (!now && start === undefined) return no(`You have no ${word} yet. Which day should it start? Then I make one of four weeks.`);
  if (start !== undefined) {
    if (shiftCalendarDay(start, 0) !== start) return no("That day is not in the calendar.");
    if (start < today) return no("That day is over. Pick today or a later day for the new plan.");
    if (start > shiftCalendarDay(today, SEEN_AHEAD)) return no("Pick a day in the next 8 weeks for the new plan.");
  }
  if (pace && sport === "ride") return no("A cycling plan goes by effort, so it has no pace.");
  if (pace && (pace < FASTEST || pace > SLOWEST)) return no(`A pace of ${paceWords(pace)} cannot be right. Which pace do you mean?`);
  const days = start === undefined ? now!.days : makeEndurancePlan(start, sport, null).sessions.map((s) => ({ date: s.date, workout: enduranceName(s, sport), easier: false }));
  const had = now?.pace ?? null, after = pace === undefined ? had : pace, done: RunsChange = { pace: after, easier: [], planned: [] };
  let already: string | null = null;
  for (const [dates, to] of [[easier, true], [planned, false]] as const) {
    for (const date of new Set(dates)) {
      const on = days.find((d) => d.date === date);
      if (!on) return no(`Your ${word} has no ${sport} on ${day(date)}. Which one do you mean?`);
      const said = `${on.workout} on ${day(date)}`;
      if (date < today) return no(`${said} is over. Which one do you mean?`);
      if (to && planned.includes(date)) return no(`Should ${said} be easier, or as planned?`);
      if (to && on.workout.startsWith("Easy")) already ??= `${said} is easy already.`;
      else if (!!on.easier === to) already ??= `${said} is ${to ? "easier" : "as planned"} already.`;
      else done[to ? "easier" : "planned"] = [...done[to ? "easier" : "planned"], { date, workout: on.workout }];
    }
  }
  if (start !== undefined || after !== had || done.easier.length || done.planned.length) return done;
  return no(already ?? (after === null ? "Your plan has no pace now either. Steady runs go by effort." : `Your pace is ${paceWords(after)} already.`));
}
