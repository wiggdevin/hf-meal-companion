// move_workout: puts planned workouts on other days of the plan that the person's phone holds, all of them or none.
import { z } from "zod";
import { describedEnum, groundedBaseSchema, LOCAL_DATE, localDate, type GroundedBase } from "@/lib/coach/actions/fields";
import { dayLabel, weekdayName } from "@/lib/coach/actions/copy";
import { act, clarify } from "@/lib/coach/actions/ground-kit";
import type { ActionSpec } from "@/lib/coach/actions/spec";
import { shiftCalendarDay } from "@/lib/today/calendar";
import { MAX_ROUTINE_NAME } from "@/lib/training/limits";
import type { MoveReceipt } from "@/lib/training/move-client";
import { NO_WORKOUT, planMoves } from "@/lib/training/moves";

const MAX_MOVES = 7;
const input = z.object({ kind: z.literal("move_workout"), moves: z.array(z.object({ from: localDate(), to: localDate() })).min(1).max(MAX_MOVES), everyWeek: z.boolean().optional() });
type Input = z.infer<typeof input>;
type Types = {
  kind: "move_workout"; input: Input;
  action: GroundedBase & { kind: "move_workout"; moves: { from: string; to: string; workout: string }[]; everyWeek?: boolean };
  token: { kind: "move_workout" } & MoveReceipt;
};
const target = (a: Pick<Input, "everyWeek">, to: string) => a.everyWeek ? `${weekdayName(to)}s` : dayLabel(to);
const what = ({ moves, ...a }: Types["action"]) => moves.length === 1 ? `${moves[0].workout} to ${target(a, moves[0].to)}` : `${moves.length} workouts${a.everyWeek ? ", every week" : ""}`;
/** The plan that the model reads gives each date its weekday, so that can come along. */
const PAIR = /^(?:[a-z]{3,9},?\s+)?(\d{4}-\d\d-\d\d)\s*(?:to|-+>|→)\s*(?:[a-z]{3,9},?\s+)?(\d{4}-\d\d-\d\d)$/i;

/** Several of these in one answer are one ask: "a day earlier" for three workouts must not swap them on the way. */
export function joinMoves<A extends { kind: string }>(actions: readonly A[]): A[] {
  const isMove = (a: A): a is A & Input => a.kind === "move_workout", all = actions.filter(isMove);
  const one = all.every((a) => !!a.everyWeek === !!all[0].everyWeek) ? all.flatMap((a) => a.moves).filter((m, i, list) => list.findIndex((x) => x.from === m.from && x.to === m.to) === i) : [];
  return one.length === 0 || one.length > MAX_MOVES ? [...actions] : actions.flatMap((a, i) => !isMove(a) ? [a] : i === actions.findIndex(isMove) ? [{ ...a, moves: one }] : []);
}

export const moveWorkout: ActionSpec<Types> = {
  kind: "move_workout", input,
  wire: {
    named: [], strings: ["repeat"], stringsRest: { field: "moves", max: MAX_MOVES },
    fields: { repeat: describedEnum(["once", "weekly"]), moves: z.array(z.string().max(40)).max(MAX_MOVES) },
    stringsDoc: ` — once or weekly, then "YYYY-MM-DD to YYYY-MM-DD" for each workout`,
    // With no word for how often it is one time. Any other word is no answer to go by.
    candidate: ({ repeat, moves, ...c }) => {
      const said = [repeat, moves].flat().filter((s): s is string => typeof s === "string").map((s) => s.trim()).filter(Boolean), [often = "once", ...more] = said.filter((s) => !PAIR.test(s)).map((s) => s.toLowerCase());
      return more.length || (often !== "once" && often !== "weekly") ? null
        : { ...c, moves: said.flatMap((s) => { const m = PAIR.exec(s); return m ? [{ from: m[1], to: m[2] }] : []; }), ...(often === "weekly" ? { everyWeek: true } : {}) };
    },
  },
  replay: z.object({ ...groundedBaseSchema, kind: z.literal("move_workout"), everyWeek: z.boolean().optional(),
    moves: z.array(z.object({ from: z.string().regex(LOCAL_DATE), to: z.string().regex(LOCAL_DATE), workout: z.string().min(1).max(MAX_ROUTINE_NAME) })).min(1).max(MAX_MOVES) }),
  ground: async (value, { ports: { training } }) => {
    if (!training?.plan) return clarify("I could not see the training plan of your phone just now, so no workout moved.");
    // The days as they stand now, so the phone comes to the same answer. It checks again before it writes.
    const { days, covers } = training.plan, on = new Map(days.map((d) => [d.date, d.workout]));
    const done = planMoves({ moves: [], planned: (date) => on.get(date) ?? null, start: covers?.from ?? "0000", end: covers ? shiftCalendarDay(covers.to, 1) : "9999" }, value, training.today);
    if (!("reason" in done)) return act((actionId) => ({ ...value, moves: value.moves.map((m, i) => ({ ...m, workout: done.names[i] })), actionId, flagged: [] }));
    if (done.reason === NO_WORKOUT && done.day) return clarify(`Your plan has no workout on ${dayLabel(done.day)}, so no workout moved. Which one do you mean?`);
    return clarify(value.moves.length === 1 && done.name ? `I did not move ${done.name}. ${done.reason}` : `No workout moved. ${done.name ? `${done.name}: ` : ""}${done.reason}`);
  },
  history: (a) => ` ${a.moves.map((m) => `${m.workout} ${m.from} → ${m.to}`).join("; ")}${a.everyWeek ? " every week" : ""}`,
  prompt: { rank: 130, lines: [
    "  move_workout { stringArgs: [repeat, ...moves] } — move planned workouts to other days.",
    "    Each move is \"YYYY-MM-DD to YYYY-MM-DD\". Call get_training first and take the dates from its",
    "    `plan`. Put every workout that moves in this one action: all of them move, or none. repeat",
    "    is \"weekly\" only when they mean every week from now on, else \"once\". A workout that is not",
    "    in the action but stands on the new day changes places: say so. A missed workout needs a",
    "    free day. It moves a day in the plan, never a clock time or a workout they did.",
  ] },
  example: { rank: 130, lines: () => [
    '  User: "I can\'t train Monday, do it Tuesday"',
    '  After get_training shows Upper Body on that Monday and no workout on that Tuesday:',
    '  Final: { "kind": "final", "text": "Moved Upper Body to Tuesday.", "actions": [{ "kind": "move_workout", "stringArgs": ["once", "<that Monday> to <that Tuesday>"] }] }',
  ] },
  card: {
    title: (a) => `Moved ${what(a)}`, pending: (a) => `Moving ${what(a)}`,
    lines: (a) => a.moves.length === 1 ? [] : a.moves.map((m) => ({ name: `${m.workout} to ${target(a, m.to)}`, grams: null })),
  },
};
