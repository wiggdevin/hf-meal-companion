// move_workout: puts planned workouts on other days of the plan that the person's phone holds, all of them or none.
import { z } from "zod";
import { describedEnum, groundedBaseSchema, LOCAL_DATE, localDate, type GroundedBase } from "@/lib/coach/actions/fields";
import { dayLabel, weekdayName } from "@/lib/coach/actions/copy";
import { afterRuns } from "@/lib/coach/actions/change-runs";
import { act, clarify } from "@/lib/coach/actions/ground-kit";
import type { ActionSpec } from "@/lib/coach/actions/spec";
import { movableIn, type TrainingPlan } from "@/lib/coach/training-plan";
import { shiftCalendarDay } from "@/lib/today/calendar";
import { MAX_ROUTINE_NAME } from "@/lib/training/limits";
import type { MoveReceipt } from "@/lib/training/move-client";
import { PLAN_WEEKS, planMoves, type MovablePlan } from "@/lib/training/moves";

const MAX_MOVES = 7;
const input = z.object({ kind: z.literal("move_workout"), moves: z.array(z.object({ from: localDate(), to: localDate(), workout: z.string().min(1).max(MAX_ROUTINE_NAME).optional() })).min(1).max(MAX_MOVES), everyWeek: z.boolean().optional() });
type Input = z.infer<typeof input>;
type Types = {
  kind: "move_workout"; input: Input;
  action: GroundedBase & { kind: "move_workout"; moves: { from: string; to: string; workout: string }[]; everyWeek?: boolean };
  token: { kind: "move_workout" } & MoveReceipt;
};
const target = (a: Pick<Input, "everyWeek">, to: string) => a.everyWeek ? `${weekdayName(to)}s` : dayLabel(to);
const what = ({ moves, ...a }: Types["action"]) => moves.length === 1 ? `${moves[0].workout} to ${target(a, moves[0].to)}` : `${moves.length} workouts${a.everyWeek ? ", every week" : ""}`;
/** The plan that the model reads gives each date its weekday, so that can come along. Behind the dates stands the workout, where a day has two. */
const PAIR = /^(?:[a-z]{3,9},?\s+)?(\d{4}-\d\d-\d\d)\s*(?:to|-+>|→)\s*(?:[a-z]{3,9},?\s+)?(\d{4}-\d\d-\d\d)(?:[\s:,;("“'–—-]+(?!(?:once|weekly|every)\b)([\p{L}\p{N}].*?)[)"”']*)?$/iu;
/** "…to 2027-03-09, Tuesday" says the day once more, and names no workout. */
const A_DAY = /^(?:mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:day)?$/i;
const letters = (name: string) => name.toLowerCase().replace(/\beasier\b/g, " ").replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/^(?:the|my|your) /, "");
/** "Long run" is meant by "my long run" and by "the run". */
const isMeant = (said: string | undefined, name: string) => said === undefined || ` ${letters(name)} `.includes(` ${letters(said)} `) || ` ${letters(said)} `.includes(` ${letters(name)} `);
/** What this plan holds on the day of a move, or for every week on that weekday. */
const namesIn = (plan: MovablePlan, { from }: Input["moves"][number], everyWeek?: boolean) =>
  Array.from({ length: everyWeek ? PLAN_WEEKS + 1 : 1 }, (_, n) => plan.planned(shiftCalendarDay(from, n * 7))).filter((x) => x !== null);
/** The plans that hold the workout of a move, each with its own name for it. The name to the letter comes first: the "Easy run" of the runs plan
 *  is not the "Easy Run" of a program. */
function meantBy(plans: readonly MovablePlan[], m: Input["moves"][number], everyWeek?: boolean): { at: number; name: string }[] {
  const all = plans.map((plan) => namesIn(plan, m, everyWeek)), exact = all.flatMap((names, at) => names.includes(m.workout ?? "") ? [{ at, name: m.workout! }] : []);
  return exact.length ? exact : all.flatMap((names, at) => { const name = names.find((x) => isMeant(m.workout, x)); return name ? [{ at, name }] : []; });
}
const namesOf = (meant: { name: string }[]) => [...new Set(meant.map((x) => x.name))];

/** Several of these in one answer are one ask: "a day earlier" for three workouts must not swap them on the way. The runs and the rides are plans of
 *  their own, so "Sunday instead of Saturday" for a lift and a run makes two. While one of the moves is a question, they stay one: then none moves. */
export function joinMoves<A extends { kind: string }>(actions: readonly A[], training?: TrainingPlan): A[] {
  const isMove = (a: A): a is A & Input => a.kind === "move_workout", all = actions.filter(isMove), plans = training?.runs ? movableIn(training) : [];
  const byPlan = (moves: Input["moves"], everyWeek?: boolean) => {
    const meant = plans.length ? moves.map((m) => meantBy(plans, m, everyWeek)) : []; if (!meant.length || meant.some((x) => namesOf(x).length !== 1)) return [moves];
    return [...new Set(meant.map((x) => x[0].at))].map((n) => moves.filter((_, i) => meant[i][0].at === n));
  };
  const one = all.every((a) => !!a.everyWeek === !!all[0].everyWeek) ? all.flatMap((a) => a.moves).filter((m, i, list) => list.findIndex((x) => x.from === m.from && x.to === m.to && x.workout === m.workout) === i) : [];
  const parts = one.length ? byPlan(one, all[0].everyWeek) : [];
  if (!parts.length || parts.some((moves) => moves.length > MAX_MOVES)) return actions.flatMap((a) => isMove(a) ? byPlan(a.moves, a.everyWeek).map((moves) => ({ ...a, moves })) : [a]);
  return actions.flatMap((a, i) => !isMove(a) ? [a] : i === actions.findIndex(isMove) ? parts.map((moves) => ({ ...a, moves })) : []);
}

export const moveWorkout: ActionSpec<Types> = {
  kind: "move_workout", input,
  wire: {
    named: [], strings: ["repeat"], stringsRest: { field: "moves", max: MAX_MOVES },
    fields: { repeat: describedEnum(["once", "weekly"]), moves: z.array(z.string().max(120)).max(MAX_MOVES) },
    stringsDoc: ` — once or weekly, then "YYYY-MM-DD to YYYY-MM-DD" for each workout`,
    // With no word for how often it is one time. Any other word is no answer to go by.
    candidate: ({ repeat, moves, ...c }) => {
      const said = [repeat, moves].flat().filter((s): s is string => typeof s === "string").map((s) => s.trim()).filter(Boolean), [often = "once", ...more] = said.filter((s) => !PAIR.test(s)).map((s) => s.toLowerCase());
      return more.length || (often !== "once" && often !== "weekly") ? null
        : { ...c, moves: said.flatMap((s) => { const m = PAIR.exec(s); return m ? [{ from: m[1], to: m[2], ...(m[3] && !A_DAY.test(m[3]) ? { workout: m[3].slice(0, MAX_ROUTINE_NAME) } : {}) }] : []; }), ...(often === "weekly" ? { everyWeek: true } : {}) };
    },
  },
  replay: z.object({ ...groundedBaseSchema, kind: z.literal("move_workout"), everyWeek: z.boolean().optional(),
    moves: z.array(z.object({ from: z.string().regex(LOCAL_DATE), to: z.string().regex(LOCAL_DATE), workout: z.string().min(1).max(MAX_ROUTINE_NAME) })).min(1).max(MAX_MOVES) }),
  ground: async (value, { ports: { training }, asked = [] }) => {
    if (!training?.plan) return clarify("I could not see the training plan of your phone just now, so no workout moved.");
    // The days as they stand now, so the phone comes to the same answer. It checks again before it writes.
    const plans = movableIn(afterRuns(training.plan, asked, training.today)), meant = value.moves.map((m) => meantBy(plans, m, value.everyWeek)), day = (i: number) => dayLabel(value.moves[i].from);
    const open = meant.findIndex((x) => namesOf(x).length > 1), gone = meant.findIndex((x) => !x.length);
    if (open >= 0) return clarify(`Your plan has ${namesOf(meant[open]).join(" and ")} on ${day(open)}, so no workout moved yet. Which one do you mean?`);
    if (gone >= 0) {
      const there = plans.flatMap((p) => namesIn(p, value.moves[gone]));
      return clarify(there.length ? `Your plan has ${there.join(" and ")} on ${day(gone)}, not ${value.moves[gone].workout}, so no workout moved. Which one do you mean?` : `Your plan has no workout on ${day(gone)}, so no workout moved. Which one do you mean?`);
    }
    const at = meant[0].find((x) => meant.every((y) => y.some((z) => z.at === x.at)))?.at ?? 0, moves = value.moves.map((m, i) => ({ ...m, workout: meant[i][0].name })), done = planMoves(plans[at], { ...value, moves }, training.today);
    if (!("reason" in done)) return act((actionId) => ({ ...value, moves: value.moves.map(({ from, to }, i) => ({ from, to, workout: done.names[i] })), actionId, flagged: [] }));
    // The workouts of another plan can move in the same answer, so this says which ones did not.
    const names = [...new Set(moves.map((m) => m.workout))];
    return clarify(`I did not move ${names.join(" and ")}. ${names.length > 1 && done.name ? `${done.name}: ` : ""}${done.reason}`);
  },
  history: (a) => ` ${a.moves.map((m) => `${m.workout} ${m.from} → ${m.to}`).join("; ")}${a.everyWeek ? " every week" : ""}`,
  card: {
    title: (a) => `Moved ${what(a)}`, pending: (a) => `Moving ${what(a)}`,
    lines: (a) => a.moves.length === 1 ? [] : a.moves.map((m) => ({ name: `${m.workout} to ${target(a, m.to)}`, grams: null })),
  },
};
