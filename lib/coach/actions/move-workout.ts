// move_workout: puts planned workouts on other days of the plan that the person's phone holds, all of them or none.
import { z } from "zod";
import { describedEnum, groundedBaseSchema, LOCAL_DATE, localDate, type GroundedBase } from "@/lib/coach/actions/fields";
import { dayLabel, weekdayName } from "@/lib/coach/actions/copy";
import { act, clarify } from "@/lib/coach/actions/ground-kit";
import type { ActionSpec } from "@/lib/coach/actions/spec";
import { movableIn, type TrainingPlan } from "@/lib/coach/training-plan";
import { shiftCalendarDay } from "@/lib/today/calendar";
import { MAX_ROUTINE_NAME } from "@/lib/training/limits";
import type { MoveReceipt } from "@/lib/training/move-client";
import { NO_WORKOUT, PLAN_WEEKS, planMoves, type MovablePlan } from "@/lib/training/moves";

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
const PAIR = /^(?:[a-z]{3,9},?\s+)?(\d{4}-\d\d-\d\d)\s*(?:to|-+>|→)\s*(?:[a-z]{3,9},?\s+)?(\d{4}-\d\d-\d\d)(?:[\s:,;(–—-]+(?!(?:once|weekly|every)\b)([\p{L}\p{N}].*?)\)?)?$/iu;
const letters = (name: string) => name.toLowerCase().replace(/\beasier\b/g, " ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** "Long run" is meant by "my long run" and by "run". */
const isMeant = (said: string | undefined, name: string) => said === undefined || ` ${letters(name)} `.includes(` ${letters(said)} `) || ` ${letters(said)} `.includes(` ${letters(name)} `);
/** What this plan holds on the day of a move, or for every week on that weekday. */
const namesIn = (plan: MovablePlan, { from }: Input["moves"][number], everyWeek?: boolean) =>
  Array.from({ length: everyWeek ? PLAN_WEEKS + 1 : 1 }, (_, n) => plan.planned(shiftCalendarDay(from, n * 7))).filter((x) => x !== null);
/** The plan's own name for the workout of each move. Null when one of them is not in this plan. */
function namedIn(plan: MovablePlan, { moves, everyWeek }: Pick<Input, "moves" | "everyWeek">) {
  const named = moves.flatMap((m) => { const workout = namesIn(plan, m, everyWeek).find((x) => isMeant(m.workout, x)); return workout ? [{ ...m, workout }] : []; });
  return named.length === moves.length ? named : null;
}

/** Several of these in one answer are one ask: "a day earlier" for three workouts must not swap them on the way. The runs and the rides are plans of
 *  their own, so "Sunday instead of Saturday" for a lift and a run makes two. */
export function joinMoves<A extends { kind: string }>(actions: readonly A[], training?: TrainingPlan): A[] {
  const isMove = (a: A): a is A & Input => a.kind === "move_workout", all = actions.filter(isMove);
  const one = all.every((a) => !!a.everyWeek === !!all[0].everyWeek) ? all.flatMap((a) => a.moves).filter((m, i, list) => list.findIndex((x) => x.from === m.from && x.to === m.to && x.workout === m.workout) === i) : [];
  if (one.length === 0 || one.length > MAX_MOVES) return [...actions];
  const plans = training?.runs ? movableIn(training) : [], home = (m: Input["moves"][number]) => Math.max(0, plans.findIndex((plan) => namedIn(plan, { moves: [m], everyWeek: all[0].everyWeek })));
  const parts = [...new Set(one.map(home))].map((n) => one.filter((m) => home(m) === n));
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
        : { ...c, moves: said.flatMap((s) => { const m = PAIR.exec(s); return m ? [{ from: m[1], to: m[2], ...(m[3] ? { workout: m[3].slice(0, MAX_ROUTINE_NAME) } : {}) }] : []; }), ...(often === "weekly" ? { everyWeek: true } : {}) };
    },
  },
  replay: z.object({ ...groundedBaseSchema, kind: z.literal("move_workout"), everyWeek: z.boolean().optional(),
    moves: z.array(z.object({ from: z.string().regex(LOCAL_DATE), to: z.string().regex(LOCAL_DATE), workout: z.string().min(1).max(MAX_ROUTINE_NAME) })).min(1).max(MAX_MOVES) }),
  ground: async (value, { ports: { training } }) => {
    if (!training?.plan) return clarify("I could not see the training plan of your phone just now, so no workout moved.");
    // The days as they stand now, so the phone comes to the same answer. It checks again before it writes.
    const plans = movableIn(training.plan), holds = plans.flatMap((plan) => { const moves = namedIn(plan, value); return moves ? [{ plan, moves }] : []; });
    const exact = holds.filter((x) => x.moves.every((m, i) => m.workout === value.moves[i].workout)), found = exact.length ? exact : holds, names = [...new Set(found.map((x) => x.moves[0].workout))];
    if (names.length > 1) return clarify(`Your plan has ${names.join(" and ")} on ${dayLabel(value.moves[0].from)}, so no workout moved yet. Which one do you mean?`);
    const { plan, moves } = found[0] ?? { plan: plans[0], moves: value.moves }, done = planMoves(plan, { ...value, moves }, training.today);
    if (!("reason" in done)) return act((actionId) => ({ ...value, moves: value.moves.map(({ from, to }, i) => ({ from, to, workout: done.names[i] })), actionId, flagged: [] }));
    // Nothing holds all of them. What stands on the day that failed says more than that the plan is another one.
    const gone = holds.length ? undefined : value.moves.find((m) => !plans.some((p) => namedIn(p, { moves: [m], everyWeek: value.everyWeek }))), there = gone && plans.flatMap((p) => namesIn(p, gone));
    if (gone && there?.length) return clarify(`Your plan has ${there.join(" and ")} on ${dayLabel(gone.from)}, not ${gone.workout}, so no workout moved. Which one do you mean?`);
    if (gone || (done.reason === NO_WORKOUT && done.day)) return clarify(`Your plan has no workout on ${dayLabel(gone?.from ?? done.day!)}, so no workout moved. Which one do you mean?`);
    return clarify(value.moves.length === 1 && done.name ? `I did not move ${done.name}. ${done.reason}` : `No workout moved. ${done.name ? `${done.name}: ` : ""}${done.reason}`);
  },
  history: (a) => ` ${a.moves.map((m) => `${m.workout} ${m.from} → ${m.to}`).join("; ")}${a.everyWeek ? " every week" : ""}`,
  card: {
    title: (a) => `Moved ${what(a)}`, pending: (a) => `Moving ${what(a)}`,
    lines: (a) => a.moves.length === 1 ? [] : a.moves.map((m) => ({ name: `${m.workout} to ${target(a, m.to)}`, grams: null })),
  },
};
